import { strFromU8, unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Download = { data: Blob | null; error: { status?: number; statusCode?: string; code?: string } | null };
const rpc = vi.fn<(name: string) => Promise<{ data: unknown; error: unknown }>>();
const download = vi.fn<(path: string) => Promise<Download>>();
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ rpc, storage: { from: () => ({ download }) } }),
}));

const { KEEP_URL_MS, downloadMyData, isMissing, startArchive } = await import('./export');

const notes = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, storage_path: `u1/n${i}.m4a` }));
const EXPORTED = {
  exported_at: '2026-12-16T10:00:00Z',
  profile: { full_name: 'Ana' },
  voice_notes: notes(6),
};
const audio = (text: string) => new Blob([text], { type: 'audio/mp4' });
/** What Storage answers for a file that was never uploaded (see voice_notes_test.ts). */
const NEVER_LANDED: Download = { data: null, error: { status: 400, statusCode: '404', code: 'NoSuchKey' } };

/** The ZIP handed to the browser to save, and the name it was given. */
let saved: { zip: Record<string, Uint8Array>; name: string } | null;
const createUrl = vi.fn<(blob: Blob) => string>(() => 'blob:zip');

const revokeUrl = vi.fn<(url: string) => void>();

beforeEach(() => {
  // Lets go of any link an earlier test left.
  window.dispatchEvent(new Event('pagehide'));
  vi.clearAllMocks();
  saved = null;
  URL.createObjectURL = createUrl;
  URL.revokeObjectURL = revokeUrl;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = createUrl.mock.calls.at(-1)?.[0] as Blob;
    const name = this.download;
    void blob.arrayBuffer().then((b) => {
      saved = { zip: unzipSync(new Uint8Array(b)), name };
    });
  });
});

const savedZip = async () => {
  await vi.waitFor(() => {
    expect(saved).not.toBeNull();
  });
  return saved as NonNullable<typeof saved>;
};

describe('startArchive', () => {
  it('holds the data as readable JSON and each file under voice-notes/', async () => {
    const archive = await startArchive();
    archive.addData({ a: 1 });
    archive.addVoiceNote('u1/aaa.m4a', new Uint8Array([1, 2, 3]));
    const zip = unzipSync(new Uint8Array(await archive.finish().arrayBuffer()));
    expect(Object.keys(zip).sort()).toEqual(['my-data.json', 'voice-notes/aaa.m4a']);
    expect(strFromU8(zip['my-data.json'] as Uint8Array)).toBe('{\n  "a": 1\n}');
    expect([...(zip['voice-notes/aaa.m4a'] as Uint8Array)]).toEqual([1, 2, 3]);
  });
});

describe('isMissing', () => {
  it('is true only for a file that was never uploaded, not for a refused session', () => {
    expect(isMissing(NEVER_LANDED.error)).toBe(true);
    expect(isMissing({ status: 404 })).toBe(true);
    expect(isMissing({ status: 404, code: 'NoSuchBucket' })).toBe(false);
    // An expired or refused token gets the same 400 and "404", but a different code.
    expect(isMissing({ status: 400, statusCode: '404', code: 'NoSuchBucket' })).toBe(false);
    expect(isMissing({ status: 400, statusCode: '403' })).toBe(false);
    expect(isMissing({ status: 500 })).toBe(false);
    expect(isMissing(null)).toBe(false);
  });
});

describe('downloadMyData', () => {
  it('saves the data and every voice note that has a file, in batches, named for the client’s day', async () => {
    rpc.mockResolvedValue({ data: EXPORTED, error: null });
    download.mockImplementation((path) =>
      Promise.resolve(path === 'u1/n4.m4a' ? NEVER_LANDED : { data: audio(`audio ${path}`), error: null }),
    );
    // 00:30 in Madrid on the 17th is still the 16th in UTC: the name follows the client's day.
    expect(await downloadMyData('Europe/Madrid', new Date('2026-12-16T23:30:00Z'))).toBe('done');
    expect(rpc).toHaveBeenCalledWith('export_my_data');
    expect(download).toHaveBeenCalledTimes(6);
    const { zip, name } = await savedZip();
    expect(name).toBe('gr-wellness-my-data-2026-12-17.zip');
    expect(Object.keys(zip).sort()).toEqual([
      'my-data.json',
      'voice-notes/n0.m4a',
      'voice-notes/n1.m4a',
      'voice-notes/n2.m4a',
      'voice-notes/n3.m4a',
      'voice-notes/n5.m4a',
    ]);
    expect(JSON.parse(strFromU8(zip['my-data.json'] as Uint8Array))).toEqual(EXPORTED);
    expect(strFromU8(zip['voice-notes/n5.m4a'] as Uint8Array)).toBe('audio u1/n5.m4a');
  });

  it('adds the profile photo as profile-photo.jpg, fetched from its own bucket', async () => {
    const photo = '11111111-1111-4111-8111-000000000102/a1b2c3d4-0001-4000-8000-000000000001.jpg';
    rpc.mockResolvedValue({
      data: { profile: { full_name: 'Ana', avatar_path: photo }, voice_notes: [] },
      error: null,
    });
    download.mockResolvedValue({ data: new Blob(['jpeg'], { type: 'image/jpeg' }), error: null });
    expect(await downloadMyData('Europe/London')).toBe('done');
    expect(download.mock.calls).toEqual([[photo]]);
    const { zip } = await savedZip();
    expect(Object.keys(zip).sort()).toEqual(['my-data.json', 'profile-photo.jpg']);
    expect(strFromU8(zip['profile-photo.jpg'] as Uint8Array)).toBe('jpeg');
  });

  it('leaves out a photo whose file is gone, and stops when it can’t be fetched', async () => {
    const photo = '11111111-1111-4111-8111-000000000102/a1b2c3d4-0001-4000-8000-000000000001.jpg';
    rpc.mockResolvedValue({ data: { profile: { avatar_path: photo }, voice_notes: [] }, error: null });
    download.mockResolvedValue(NEVER_LANDED);
    expect(await downloadMyData('Europe/London')).toBe('done');
    expect(Object.keys((await savedZip()).zip)).toEqual(['my-data.json']);
    saved = null;
    download.mockResolvedValue({ data: null, error: { status: 500 } });
    expect(await downloadMyData('Europe/London')).toBe('failed');
    // A path the app never makes is not asked for.
    download.mockClear();
    rpc.mockResolvedValue({ data: { profile: { avatar_path: '../x.jpg' }, voice_notes: [] }, error: null });
    expect(await downloadMyData('Europe/London')).toBe('done');
    expect(download).not.toHaveBeenCalled();
  });

  it('saves nothing when the data cannot be fetched', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
    expect(await downloadMyData('Europe/London')).toBe('failed');
    expect(download).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('saves nothing when a file that exists cannot be fetched, rather than a download missing it', async () => {
    rpc.mockResolvedValue({ data: EXPORTED, error: null });
    for (const error of [{ status: 500 }, { status: 400, statusCode: '404', code: 'NoSuchBucket' }]) {
      download.mockResolvedValue({ data: null, error });
      expect(await downloadMyData('Europe/London')).toBe('failed');
    }
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('works for someone with no voice notes: the data alone', async () => {
    rpc.mockResolvedValue({ data: { profile: {}, voice_notes: [] }, error: null });
    expect(await downloadMyData('Europe/London')).toBe('done');
    expect(download).not.toHaveBeenCalled();
    expect(Object.keys((await savedZip()).zip)).toEqual(['my-data.json']);
  });

  it('keeps the link until the next download, the page going, or five minutes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      rpc.mockResolvedValue({ data: { voice_notes: [] }, error: null });
      createUrl
        .mockReturnValueOnce('blob:first')
        .mockReturnValueOnce('blob:second')
        .mockReturnValueOnce('blob:third');
      await downloadMyData('Europe/London');
      expect(revokeUrl).not.toHaveBeenCalled();
      await downloadMyData('Europe/London');
      expect(revokeUrl.mock.calls).toEqual([['blob:first']]);
      // The first link's timer finds a newer link and leaves it alone.
      vi.advanceTimersByTime(KEEP_URL_MS);
      expect(revokeUrl.mock.calls).toEqual([['blob:first'], ['blob:second']]);
      await downloadMyData('Europe/London');
      window.dispatchEvent(new Event('pagehide'));
      expect(revokeUrl.mock.calls.at(-1)).toEqual(['blob:third']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('video notes (DECISIONS 2026-12-28)', () => {
  it('a video note’s file comes from video-notes and goes under video-notes/; a voice note’s as before', async () => {
    const asked: [string, string][] = [];
    vi.resetModules();
    vi.doMock('@/adapters/supabase', () => ({
      AUTH_STORAGE_KEY: 'grw-auth',
      supabase: () =>
        Promise.resolve({
          rpc,
          storage: {
            from: (bucket: string) => ({
              download: (path: string) => {
                asked.push([bucket, path]);
                return Promise.resolve({ data: new Blob([path]), error: null });
              },
            }),
          },
        }),
    }));
    const fresh = await import('./export');
    rpc.mockResolvedValue({
      data: {
        voice_notes: [
          { id: 1, storage_path: 'u1/a.m4a', mime_type: 'audio/mp4' },
          { id: 2, storage_path: 'u1/b.mp4', mime_type: 'video/mp4;codecs=avc1' },
          { id: 3, storage_path: 'u1/c.webm', mime_type: 'video/webm' },
          { id: 4, storage_path: 'u1/d.webm', mime_type: 'audio/webm;codecs=opus' },
        ],
      },
      error: null,
    });
    expect(await fresh.downloadMyData('Europe/London', new Date('2026-12-28T10:00:00Z'))).toBe('done');
    expect(asked).toEqual([
      ['voice-notes', 'u1/a.m4a'],
      ['video-notes', 'u1/b.mp4'],
      ['video-notes', 'u1/c.webm'],
      ['voice-notes', 'u1/d.webm'],
    ]);
    const { zip } = await savedZip();
    expect(Object.keys(zip).sort()).toEqual([
      'my-data.json',
      'video-notes/b.mp4',
      'video-notes/c.webm',
      'voice-notes/a.m4a',
      'voice-notes/d.webm',
    ]);
    vi.doUnmock('@/adapters/supabase');
  });
});
