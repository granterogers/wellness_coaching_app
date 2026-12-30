import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeRow } from '@/shared/library';

// Storage's errors, as storage-js builds them (an HTTP answer, or none).
const apiError = (message: string, status: number) =>
  Object.assign(new Error(message), { name: 'StorageApiError', status, statusCode: String(status) });
const noAnswer = () => Object.assign(new Error('fetch failed'), { name: 'StorageUnknownError' });

// A fake Supabase: each upload, write and room read answers from a queue the test fills, and every
// call is logged, so a test can say exactly what was sent and what was removed.
type Answer = 'created' | 'duplicate' | 'refused' | 'lost' | 'never';
const log: string[] = [];
let uploads: Answer[] = [];
let writes: ({ code: string } | null)[] = [];
let space = { used_bytes: 0, cap_bytes: 524288000, all_used_bytes: 0, all_cap_bytes: 891289600 };

function upload(bucket: string) {
  return (path: string) => {
    log.push(`upload ${bucket} ${path}`);
    const a = uploads.shift() ?? 'created';
    if (a === 'never') return new Promise(() => undefined);
    if (a === 'created') return Promise.resolve({ data: { path }, error: null });
    if (a === 'duplicate')
      return Promise.resolve({
        data: null,
        error: apiError('The resource already exists', 409),
      });
    if (a === 'refused')
      return Promise.resolve({
        data: null,
        error: apiError('new row violates row-level security policy', 403),
      });
    return Promise.resolve({
      data: null,
      error: noAnswer(),
    });
  };
}
const sb = {
  storage: {
    from: (bucket: string) => ({
      upload: upload(bucket),
      remove: (paths: string[]) => {
        log.push(`remove ${bucket} ${paths.join(' ')}`);
        return Promise.resolve({ data: [], error: null });
      },
    }),
  },
  from: () => ({
    insert: () => {
      log.push('insert');
      return Promise.resolve({ error: writes.shift() ?? null });
    },
    update: (row: PracticeRow) => ({
      eq: () => {
        log.push(`update audio=${String(row.audio_path)} video=${String(row.video_path)}`);
        const error = writes.shift() ?? null;
        return Promise.resolve({ error, count: error ? null : 1 });
      },
    }),
  }),
  rpc: () => ({
    single: () => {
      log.push('room');
      return Promise.resolve({ data: space, error: null });
    },
  }),
};
vi.mock('@/adapters/supabase', () => ({ AUTH_STORAGE_KEY: 'grw-auth', supabase: () => Promise.resolve(sb) }));
vi.mock('@/adapters/auth', () => ({ localUserId: () => 'c0' }));
vi.mock('@/app/queryClient', () => ({ queryClient: { invalidateQueries: () => Promise.resolve() } }));

const { savePractice, LibraryFailed, roomOf, uploadWaitMs } = await import('./data');

const ROW = { title_en: 'Squat', audio_path: null, video_path: null } as unknown as PracticeRow;
const REC = { file: new File(['a'], 'a.m4a'), path: 'c0/rec.m4a', contentType: 'audio/mp4' };
const VID = {
  blob: new Blob([new Uint8Array(1000)], { type: 'video/mp4' }),
  path: 'c0/vid.mp4',
  seconds: 60,
};
const base = { id: 'p1', isNew: false, row: ROW, changesFixed: false };

async function reason(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return 'saved';
  } catch (e) {
    expect(e).toBeInstanceOf(LibraryFailed);
    return (e as InstanceType<typeof LibraryFailed>).reason;
  }
}

beforeEach(() => {
  log.length = 0;
  uploads = [];
  writes = [];
  space = { used_bytes: 0, cap_bytes: 524288000, all_used_bytes: 0, all_cap_bytes: 891289600 };
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a save whose answer was lost, then tried again', () => {
  it('keeps a recording that was there already when the video then fails: the lost write may name it', async () => {
    // The first try: both files land, the write commits, and its answer is lost.
    uploads = ['created', 'created'];
    writes = [{ code: '' }];
    expect(await reason(savePractice({ ...base, recording: REC, video: VID }))).toBe('network');
    expect(log.filter((l) => l.startsWith('remove'))).toEqual([]);
    // The retry, the paths passed as ones a lost save may have named: the recording is there
    // already, and the video upload is refused.
    log.length = 0;
    uploads = ['duplicate', 'refused'];
    expect(
      await reason(
        savePractice({
          ...base,
          recording: REC,
          video: VID,
          storedAudio: [null, null, REC.path],
          storedVideo: [null, null, VID.path],
        }),
      ),
    ).toBe('videoUpload');
    expect(log).toEqual([`upload practice-audio ${REC.path}`, `upload practice-video ${VID.path}`, 'room']);
  });

  it('keeps it even when the form lost track of the earlier try: only a file this call made goes', async () => {
    uploads = ['duplicate', 'refused'];
    expect(await reason(savePractice({ ...base, recording: REC, video: VID }))).toBe('videoUpload');
    expect(log.filter((l) => l.startsWith('remove'))).toEqual([]);
  });

  it('a refused write takes away only the files this call put there', async () => {
    uploads = ['duplicate', 'created'];
    writes = [{ code: '42501' }];
    expect(await reason(savePractice({ ...base, recording: REC, video: VID }))).toBe(null);
    expect(log.filter((l) => l.startsWith('remove'))).toEqual([`remove practice-video ${VID.path}`]);
  });

  it('never a file a lost save may have named, even one this call made again', async () => {
    uploads = ['created', 'created'];
    writes = [{ code: '42501' }];
    await reason(
      savePractice({ ...base, recording: REC, video: VID, storedAudio: [REC.path], storedVideo: [VID.path] }),
    );
    expect(log.filter((l) => l.startsWith('remove'))).toEqual([]);
  });
});

describe('a save', () => {
  it('uploads first, then names the files, then removes the ones it replaced', async () => {
    const r = await reason(
      savePractice({
        ...base,
        recording: REC,
        video: VID,
        storedAudio: ['c0/old.m4a'],
        storedVideo: ['c0/old.mp4'],
      }),
    );
    expect(r).toBe('saved');
    expect(log).toEqual([
      `upload practice-audio ${REC.path}`,
      `upload practice-video ${VID.path}`,
      `update audio=${REC.path} video=${VID.path}`,
      'remove practice-audio c0/old.m4a',
      'remove practice-video c0/old.mp4',
    ]);
  });

  it('a refused write takes both new files away again', async () => {
    writes = [{ code: '42501' }];
    expect(await reason(savePractice({ ...base, recording: REC, video: VID }))).toBe(null);
    expect(log.filter((l) => l.startsWith('remove'))).toEqual([
      `remove practice-audio ${REC.path}`,
      `remove practice-video ${VID.path}`,
    ]);
  });

  it('a refused video takes away the recording this call put there, and names the room when that is why', async () => {
    uploads = ['created', 'refused'];
    space = { ...space, used_bytes: 524288000 - 999 };
    expect(await reason(savePractice({ ...base, recording: REC, video: VID }))).toBe('room');
    expect(log.filter((l) => l.startsWith('remove'))).toEqual([`remove practice-audio ${REC.path}`]);
  });

  it('names the room when every bucket together is nearly full, though the coach has room', async () => {
    uploads = ['refused'];
    space = { ...space, all_used_bytes: 891289600 - 10 };
    expect(await reason(savePractice({ ...base, video: VID }))).toBe('room');
  });

  it('a recording refused says so; one with no answer is a lost answer, and stays', async () => {
    uploads = ['refused'];
    expect(await reason(savePractice({ ...base, recording: REC }))).toBe('upload');
    uploads = ['lost'];
    expect(await reason(savePractice({ ...base, recording: REC }))).toBe('network');
    uploads = ['created', 'lost'];
    log.length = 0;
    expect(await reason(savePractice({ ...base, recording: REC, video: VID }))).toBe('network');
    // The video may still land; the recording this call made goes (no write named it).
    expect(log.filter((l) => l.startsWith('remove'))).toEqual([`remove practice-audio ${REC.path}`]);
  });

  it('a recording refused because every bucket together is nearly full says so', async () => {
    uploads = ['refused'];
    // The figure comes rounded up to whole MiB, so a recording near the edge is named as no room.
    space = { ...space, all_used_bytes: 891289600 };
    expect(await reason(savePractice({ ...base, recording: REC }))).toBe('recordingRoom');
    expect(log).toEqual([`upload practice-audio ${REC.path}`, 'room']);
    // With room left, a refusal is the plain one.
    uploads = ['refused'];
    space = { ...space, all_used_bytes: 0 };
    expect(await reason(savePractice({ ...base, recording: REC }))).toBe('upload');
  });

  it('stops waiting for an upload that stalls, as an answer that never came', async () => {
    vi.useFakeTimers();
    uploads = ['never'];
    const saving = reason(savePractice({ ...base, video: VID }));
    await vi.advanceTimersByTimeAsync(uploadWaitMs(VID.blob.size));
    expect(await saving).toBe('network');
    expect(log).toEqual([`upload practice-video ${VID.path}`]);
  });

  it('a new video whose file waited too long to be named says so, and its file goes', async () => {
    writes = [{ code: '22023' }];
    expect(await reason(savePractice({ ...base, video: VID }))).toBe('videoLate');
    expect(log.filter((l) => l.startsWith('remove'))).toEqual([`remove practice-video ${VID.path}`]);
    writes = [{ code: '22023' }];
    expect(await reason(savePractice({ ...base, recording: REC }))).toBe(null);
  });

  it('a new practice that waited too long says so too', async () => {
    writes = [{ code: '22023' }];
    expect(await reason(savePractice({ ...base, isNew: true, video: VID }))).toBe('videoLate');
  });
});

describe('the room and the wait', () => {
  it('a new video may take the less of the coach’s room and what every bucket has left', () => {
    expect(roomOf({ used: 100, cap: 1000, allUsed: 0, allCap: 5000 })).toBe(900);
    expect(roomOf({ used: 100, cap: 1000, allUsed: 4500, allCap: 5000 })).toBe(500);
    expect(roomOf({ used: 1200, cap: 1000, allUsed: 0, allCap: 5000 })).toBe(0);
  });

  it('waits a minute, and a second for every 100 kB', () => {
    expect(uploadWaitMs(0)).toBe(60_000);
    expect(uploadWaitMs(1)).toBe(61_000);
    expect(uploadWaitMs(24_000_000)).toBe(300_000);
  });
});
