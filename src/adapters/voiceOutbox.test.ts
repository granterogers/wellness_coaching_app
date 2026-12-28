import 'fake-indexeddb/auto';
import { clear, del, get } from 'idb-keyval';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real store (fake-indexeddb), with reads that a test can make fail once.
vi.mock('idb-keyval', async (original) => {
  const real = await original<typeof import('idb-keyval')>();
  return { ...real, get: vi.fn(real.get) };
});
vi.mock('./supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.reject(new Error('unused')),
}));
import type { VoiceNote } from './voiceOutbox';

const {
  keepAndSend,
  saveVoiceNote,
  sendVoiceNote,
  sendVoiceNotes,
  startSendingVoiceNotes,
  storageStatus,
  voiceNoteAudio,
  waitingVoiceNotes,
  VOICE_RETRY_MS,
  VOICE_SEND_TIMEOUT_MS,
} = await import('./voiceOutbox');
const { MAX_VOICE_BYTES } = await import('@/shared/voice');

const USER = '11111111-1111-4111-8111-000000000104';
const signIn = (id: string) => {
  localStorage.setItem('grw-auth', JSON.stringify({ refresh_token: 'r', user: { id } }));
};

interface Op {
  table: string;
  action: 'insert' | 'select' | 'delete';
  body?: unknown;
  filters: [string, unknown][];
}
interface Reply {
  data?: unknown;
  error?: { code?: string } | null;
  status: number;
}

/** A Supabase client whose answers come from `reply`, recording every request. */
function fakeClient(
  reply: (op: Op) => Reply,
  upload: (path: string, contentType: string) => { error: object | null } = () => ({ error: null }),
) {
  const ops: Op[] = [];
  const uploads: { path: string; contentType: string; size: number }[] = [];
  const from = (table: string) => {
    const op: Op = { table, action: 'select', filters: [] };
    const builder = {
      insert(body: unknown) {
        op.action = 'insert';
        op.body = body;
        return builder;
      },
      delete() {
        op.action = 'delete';
        return builder;
      },
      select() {
        return builder;
      },
      eq(column: string, value: unknown) {
        op.filters.push([column, value]);
        return builder;
      },
      abortSignal() {
        return builder;
      },
      maybeSingle() {
        return builder;
      },
      then(resolve: (r: Reply & { error: Reply['error'] }) => void) {
        ops.push(op);
        const r = reply(op);
        resolve({ data: r.data ?? null, error: r.error ?? null, status: r.status });
      },
    };
    return builder;
  };
  const storage = {
    from: () => ({
      upload: (path: string, blob: Blob, options: { contentType: string }) => {
        uploads.push({ path, contentType: options.contentType, size: blob.size });
        return Promise.resolve(upload(path, options.contentType));
      },
    }),
  };
  return { sb: { from, storage } as unknown as SupabaseClient, ops, uploads };
}

const note = (over: Partial<VoiceNote> = {}): VoiceNote => ({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  fileId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  mimeType: 'audio/mp4;codecs=mp4a.40.2',
  durationSec: 7,
  recordedAt: '2026-12-16T09:00:00Z',
  ...over,
});
const AUDIO = new Uint8Array([1, 2, 3]).buffer;
const send = (n: VoiceNote, sb: SupabaseClient) => sendVoiceNote(n, AUDIO, USER, sb);
const SENT = { result: 'sent', fault: false };
const PATH = `${USER}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.m4a`;
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

beforeEach(() => {
  signIn(USER);
});
afterEach(async () => {
  localStorage.clear();
  await clear();
});

describe('sendVoiceNote', () => {
  it('creates the row, then uploads the file to its path', async () => {
    const { sb, ops, uploads } = fakeClient(() => ({ status: 201 }));
    expect(await send(note(), sb)).toEqual(SENT);
    expect(ops).toEqual([
      {
        table: 'voice_notes',
        action: 'insert',
        filters: [],
        body: {
          client_id: USER,
          storage_path: PATH,
          duration_sec: 7,
          mime_type: 'audio/mp4;codecs=mp4a.40.2',
          client_generated_id: note().id,
        },
      },
    ]);
    expect(uploads).toEqual([{ path: PATH, contentType: 'audio/mp4', size: 3 }]);
  });

  it('a resend whose row is fresh uploads; a file already there counts as sent', async () => {
    const { sb, uploads } = fakeClient(
      (op) =>
        op.action === 'insert'
          ? { status: 409, error: { code: '23505' } }
          : { status: 200, data: { created_at: minutesAgo(5) } },
      () => ({ error: { status: 400, statusCode: '409' } }),
    );
    expect(await send(note(), sb)).toEqual(SENT);
    expect(uploads).toHaveLength(1);
  });

  it('a row too old for its file is replaced by a fresh one, then the file goes up', async () => {
    let inserts = 0;
    const { sb, ops, uploads } = fakeClient((op) => {
      if (op.action === 'insert')
        return ++inserts === 1 ? { status: 409, error: { code: '23505' } } : { status: 201 };
      if (op.action === 'delete') return { status: 200, data: [{ id: 3 }] };
      return { status: 200, data: { created_at: minutesAgo(50) } };
    });
    expect(await send(note(), sb)).toEqual(SENT);
    expect(ops.map((o) => o.action)).toEqual(['insert', 'select', 'delete', 'insert']);
    expect(ops[2]?.filters).toEqual([['client_generated_id', note().id]]);
    expect(uploads).toHaveLength(1);
  });

  it('an old row the delete policy keeps (its file is there) means the note arrived', async () => {
    const { sb, uploads } = fakeClient((op) => {
      if (op.action === 'insert') return { status: 409, error: { code: '23505' } };
      if (op.action === 'delete') return { status: 200, data: [] };
      return { status: 200, data: { created_at: minutesAgo(90) } };
    });
    expect(await send(note(), sb)).toEqual(SENT);
    expect(uploads).toEqual([]);
  });

  it('a row the server refuses (no consent, logging closed, the daily cap) is dropped', async () => {
    for (const error of [{ code: '42501' }, { code: '23514' }]) {
      const { sb, uploads } = fakeClient(() => ({ status: error.code === '42501' ? 403 : 400, error }));
      expect(await send(note(), sb)).toEqual({ result: 'drop', fault: false });
      expect(uploads).toEqual([]);
    }
  });

  it('no answer (offline) waits for later', async () => {
    const { sb } = fakeClient(() => ({ status: 0, error: {} }));
    expect(await send(note(), sb)).toEqual({ result: 'later', fault: false });
    const offlineUpload = fakeClient(
      () => ({ status: 201 }),
      () => ({ error: { name: 'StorageUnknownError' } }),
    );
    expect(await send(note(), offlineUpload.sb)).toEqual({ result: 'later', fault: false });
  });

  it('a server fault waits for later and counts as one', async () => {
    const { sb } = fakeClient(() => ({ status: 503, error: {} }));
    expect(await send(note(), sb)).toEqual({ result: 'later', fault: true });
    const failingUpload = fakeClient(
      () => ({ status: 201 }),
      () => ({ error: { status: 400, statusCode: '500' } }),
    );
    expect(await send(note(), failingUpload.sb)).toEqual({ result: 'later', fault: true });
  });

  it('a refused file renews the row once on the server’s word (a wrong device clock), then goes up', async () => {
    let tries = 0;
    const { sb, ops, uploads } = fakeClient(
      (op) => (op.action === 'delete' ? { status: 200, data: [{ id: 3 }] } : { status: 201 }),
      () => (++tries === 1 ? { error: { status: 400, statusCode: '403' } } : { error: null }),
    );
    expect(await send(note(), sb)).toEqual(SENT);
    expect(ops.map((o) => o.action)).toEqual(['insert', 'delete', 'insert']);
    expect(uploads).toHaveLength(2);
  });

  it('a renewal another tab beat waits for later', async () => {
    let inserts = 0;
    const { sb, uploads } = fakeClient(
      (op) => {
        if (op.action === 'delete') return { status: 200, data: [{ id: 3 }] };
        return ++inserts === 1 ? { status: 201 } : { status: 409, error: { code: '23505' } };
      },
      () => ({ error: { status: 400, statusCode: '403' } }),
    );
    expect(await send(note(), sb)).toEqual({ result: 'later', fault: false });
    expect(uploads).toHaveLength(1);
  });

  it('a renewal past the day’s ten fresh deletes (429) waits for later, the note kept', async () => {
    const { sb, ops, uploads } = fakeClient((op) => {
      if (op.action === 'insert') return { status: 409, error: { code: '23505' } };
      if (op.action === 'delete') return { status: 429, error: { code: 'PT429' } };
      return { status: 200, data: { created_at: minutesAgo(50) } };
    });
    expect(await send(note(), sb)).toEqual({ result: 'later', fault: true });
    expect(ops.map((o) => o.action)).toEqual(['insert', 'select', 'delete']);
    expect(uploads).toHaveLength(0);
  });

  it('a renewal the server refuses (consent withdrawn meanwhile) is dropped', async () => {
    let inserts = 0;
    const { sb, uploads } = fakeClient(
      (op) => {
        if (op.action === 'delete') return { status: 200, data: [{ id: 3 }] };
        return ++inserts === 1 ? { status: 201 } : { status: 403, error: { code: '42501' } };
      },
      () => ({ error: { status: 400, statusCode: '403' } }),
    );
    expect(await send(note(), sb)).toEqual({ result: 'drop', fault: false });
    expect(uploads).toHaveLength(1);
  });

  it('a file refused again after renewing takes its row with it, so the coach never gets a silent note', async () => {
    const { sb, ops, uploads } = fakeClient(
      (op) => (op.action === 'delete' ? { status: 200, data: [{ id: 3 }] } : { status: 201 }),
      () => ({ error: { status: 400, statusCode: '403' } }),
    );
    expect(await send(note(), sb)).toEqual({ result: 'drop', fault: false });
    expect(ops.map((o) => o.action)).toEqual(['insert', 'delete', 'insert', 'delete']);
    expect(ops[3]?.filters).toEqual([['client_generated_id', note().id]]);
    expect(uploads).toHaveLength(2);
  });

  it('a lookup that fails after a duplicate row waits for later', async () => {
    const { sb, uploads } = fakeClient((op) =>
      op.action === 'insert' ? { status: 409, error: { code: '23505' } } : { status: 0, error: {} },
    );
    expect(await send(note(), sb)).toEqual({ result: 'later', fault: false });
    expect(uploads).toEqual([]);
  });

  it('drops a type the bucket would refuse without asking the server', async () => {
    const { sb, ops } = fakeClient(() => ({ status: 201 }));
    expect(await send(note({ mimeType: 'audio/ogg' }), sb)).toEqual({ result: 'drop', fault: false });
    expect(ops).toEqual([]);
  });
});

describe('a send that never answers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('times out to later, and a retry while the file is still going does not send it twice', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let finish: (answer: { error: null }) => void = () => undefined;
    const { sb, uploads } = fakeClient(() => ({ status: 201 }));
    const hanging = {
      from: sb.from.bind(sb),
      storage: {
        from: () => ({
          upload: (path: string, blob: Blob, options: { contentType: string }) => {
            uploads.push({ path, contentType: options.contentType, size: blob.size });
            return new Promise((resolve) => {
              finish = resolve;
            });
          },
        }),
      },
    } as unknown as SupabaseClient;
    const first = send(note(), hanging);
    await vi.advanceTimersByTimeAsync(VOICE_SEND_TIMEOUT_MS);
    expect(await first).toEqual({ result: 'later', fault: false });
    // The first upload is still going: the retry waits instead of starting another.
    const second = send(note(), hanging);
    await vi.advanceTimersByTimeAsync(0);
    expect(await second).toEqual({ result: 'later', fault: false });
    expect(uploads).toHaveLength(1);
    // Once it has landed, the next try uploads again (and would hear "already there").
    finish({ error: null });
    await vi.advanceTimersByTimeAsync(0);
    const third = send(note(), fakeClient(() => ({ status: 201 })).sb);
    expect(await third).toEqual(SENT);
  });
});

describe('the outbox', () => {
  const blob = (type: string) => new Blob([new Uint8Array([9, 9])], { type });

  it('keeps a recording on the device and starts sending it', async () => {
    const send = vi.fn(() => Promise.resolve('done'));
    expect(
      await saveVoiceNote(
        { blob: blob('audio/webm'), mimeType: 'audio/webm;codecs=opus', durationSec: 4 },
        send,
      ),
    ).toBe('saved');
    expect(send).toHaveBeenCalledOnce();
    const [saved] = await waitingVoiceNotes();
    expect(saved).toMatchObject({ mimeType: 'audio/webm;codecs=opus', durationSec: 4 });
    expect(saved).not.toHaveProperty('audio');
    expect((await voiceNoteAudio(saved?.id ?? ''))?.byteLength).toBe(2);
  });

  it('keeps nothing when nothing was captured, or more than the bucket takes', async () => {
    const send = vi.fn(() => Promise.resolve('done'));
    const empty = new Blob([], { type: 'audio/mp4' });
    expect(await saveVoiceNote({ blob: empty, mimeType: 'audio/mp4', durationSec: 4 }, send)).toBe('empty');
    const huge = new Blob([new Uint8Array(MAX_VOICE_BYTES + 1)], { type: 'audio/mp4' });
    expect(await saveVoiceNote({ blob: huge, mimeType: 'audio/mp4', durationSec: 4 }, send)).toBe('tooLarge');
    const most = new Blob([new Uint8Array(MAX_VOICE_BYTES)], { type: 'audio/mp4' });
    expect(await saveVoiceNote({ blob: most, mimeType: 'audio/mp4', durationSec: 4 }, send)).toBe('saved');
    expect(send).toHaveBeenCalledOnce();
    expect(await waitingVoiceNotes()).toHaveLength(1);
  });

  it('a save the send rejects is still saved', async () => {
    const send = vi.fn(() => Promise.reject(new Error('boom')));
    expect(
      await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: 4 }, send),
    ).toBe('saved');
    expect(await waitingVoiceNotes()).toHaveLength(1);
  });

  it('keeps nothing for a type the bucket refuses, or with nobody signed in', async () => {
    const send = vi.fn(() => Promise.resolve('done'));
    expect(
      await saveVoiceNote({ blob: blob('audio/ogg'), mimeType: 'audio/ogg', durationSec: 4 }, send),
    ).toBe('failed');
    localStorage.clear();
    expect(
      await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: 4 }, send),
    ).toBe('failed');
    expect(send).not.toHaveBeenCalled();
    signIn(USER);
    expect(await waitingVoiceNotes()).toEqual([]);
  });

  it('sends oldest first, removes what landed, and stops at the first that must wait', async () => {
    const quiet = () => Promise.resolve('done' as const);
    for (const d of [3, 5, 8])
      await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: d }, quiet);
    const { sb, uploads } = fakeClient((op) =>
      (op.body as { duration_sec: number }).duration_sec === 5 ? { status: 0, error: {} } : { status: 201 },
    );
    expect(await sendVoiceNotes(sb)).toBe('later');
    expect(uploads).toHaveLength(1);
    const left = await waitingVoiceNotes();
    expect(left.map((n) => n.durationSec)).toEqual([5, 8]);
    // Being offline is no fault: it never counts towards giving up.
    expect(left[0]).not.toHaveProperty('faults');
    expect(left[0]).not.toHaveProperty('failedSince');

    const failing = fakeClient(() => ({ status: 503, error: {} }));
    expect(await sendVoiceNotes(failing.sb)).toBe('later');
    const [first] = await waitingVoiceNotes();
    expect(first).toMatchObject({ faults: 1 });
    expect(first?.failedSince).toEqual(expect.any(String));
    const since = first?.failedSince;
    expect(await sendVoiceNotes(failing.sb)).toBe('later');
    expect((await waitingVoiceNotes())[0]).toMatchObject({ faults: 2, failedSince: since });

    const online = fakeClient(() => ({ status: 201 }));
    expect(await sendVoiceNotes(online.sb)).toBe('done');
    expect(await waitingVoiceNotes()).toEqual([]);
  });

  it('drops a note the server refuses and carries on with the next', async () => {
    const quiet = () => Promise.resolve('done' as const);
    for (const d of [3, 5])
      await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: d }, quiet);
    const { sb, uploads } = fakeClient((op) =>
      (op.body as { duration_sec: number }).duration_sec === 3
        ? { status: 400, error: { code: '23514' } }
        : { status: 201 },
    );
    expect(await sendVoiceNotes(sb)).toBe('done');
    expect(uploads).toHaveLength(1);
    expect(await waitingVoiceNotes()).toEqual([]);
  });

  it('a send asked for while one is running goes round again, so a reconnection mid-send is not lost', async () => {
    await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: 3 }, () =>
      Promise.resolve('done' as const),
    );
    let online = false;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { sb, uploads } = fakeClient(() => ({ status: 201 }));
    const slow = {
      from: sb.from.bind(sb),
      storage: {
        from: () => ({
          upload: async (path: string, file: Blob, options: { contentType: string }) => {
            if (!online) {
              await held;
              return { error: { name: 'StorageUnknownError' } };
            }
            return sb.storage.from('voice-notes').upload(path, file, options);
          },
        }),
      },
    } as unknown as SupabaseClient;
    const first = sendVoiceNotes(slow);
    await new Promise((r) => setTimeout(r, 10));
    online = true;
    const second = sendVoiceNotes(slow); // the 'online' event, while the first is still sending
    release();
    expect(await first).toBe('done');
    expect(await second).toBe('done');
    expect(uploads).toHaveLength(1);
    expect(await waitingVoiceNotes()).toEqual([]);
  });

  it('drops a listed note whose audio the device lost, and sends the rest', async () => {
    const quiet = () => Promise.resolve('done' as const);
    for (const d of [3, 5])
      await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: d }, quiet);
    const [lost] = await waitingVoiceNotes();
    await del(`grw-voice-audio:${USER}:${lost?.id ?? ''}`);
    const { sb, ops } = fakeClient(() => ({ status: 201 }));
    expect(await sendVoiceNotes(sb)).toBe('done');
    expect(ops.map((o) => (o.body as { duration_sec: number }).duration_sec)).toEqual([5]);
    expect(await waitingVoiceNotes()).toEqual([]);
  });

  it('a failed read of a note’s audio keeps the note for later', async () => {
    await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: 3 }, () =>
      Promise.resolve('done' as const),
    );
    const real = await vi.importActual<typeof import('idb-keyval')>('idb-keyval');
    // The list reads; the audio's read fails this time.
    vi.mocked(get)
      .mockImplementationOnce((key) => real.get(key))
      .mockRejectedValueOnce(new Error('connection lost'));
    const { sb, ops } = fakeClient(() => ({ status: 201 }));
    expect(await sendVoiceNotes(sb)).toBe('later');
    expect(ops).toEqual([]);
    expect(await waitingVoiceNotes()).toHaveLength(1);
    expect(await sendVoiceNotes(sb)).toBe('done');
  });

  it('a failed read of the list never writes over it', async () => {
    const quiet = () => Promise.resolve('done' as const);
    for (const d of [3, 5])
      await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: d }, quiet);
    vi.mocked(get).mockRejectedValueOnce(new Error('connection lost'));
    expect(
      await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: 8 }, quiet),
    ).toBe('failed');
    expect((await waitingVoiceNotes()).map((n) => n.durationSec)).toEqual([3, 5]);
  });

  it('a send that throws waits for later', async () => {
    await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: 3 }, () =>
      Promise.resolve('done' as const),
    );
    const broken = {
      from: () => {
        throw new Error('boom');
      },
    } as unknown as SupabaseClient;
    expect(await sendVoiceNotes(broken)).toBe('later');
    expect(await waitingVoiceNotes()).toHaveLength(1);
  });

  it('forgets a sent note’s audio too', async () => {
    await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: 3 }, () =>
      Promise.resolve('done' as const),
    );
    const [saved] = await waitingVoiceNotes();
    const { sb } = fakeClient(() => ({ status: 201 }));
    expect(await sendVoiceNotes(sb)).toBe('done');
    expect(await voiceNoteAudio(saved?.id ?? '')).toBeUndefined();
  });

  it('does nothing with nobody signed in', async () => {
    localStorage.clear();
    const { sb, ops } = fakeClient(() => ({ status: 201 }));
    expect(await sendVoiceNotes(sb)).toBe('done');
    expect(ops).toEqual([]);
  });
});

describe('startSendingVoiceNotes', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it('sends now, when back online and when visible, and retries while notes wait', async () => {
    vi.useFakeTimers();
    const results: ('done' | 'later')[] = ['later', 'done', 'done', 'done'];
    const send = vi.fn(() => Promise.resolve(results.shift() ?? 'done'));
    const stop = startSendingVoiceNotes(send);
    expect(send).toHaveBeenCalledTimes(1);
    await settle();
    await vi.advanceTimersByTimeAsync(VOICE_RETRY_MS);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(VOICE_RETRY_MS * 3);
    expect(send).toHaveBeenCalledTimes(2); // nothing waiting: no more retries
    dispatchEvent(new Event('online'));
    expect(send).toHaveBeenCalledTimes(3);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(send).toHaveBeenCalledTimes(4);
    stop();
    dispatchEvent(new Event('online'));
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('a send that rejects is retried later', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const send = vi.fn(() =>
      ++calls === 1 ? Promise.reject(new Error('boom')) : Promise.resolve('done' as const),
    );
    const stop = startSendingVoiceNotes(send);
    await settle();
    await vi.advanceTimersByTimeAsync(VOICE_RETRY_MS);
    expect(send).toHaveBeenCalledTimes(2);
    stop();
  });

  it('stopping cancels a pending retry', async () => {
    vi.useFakeTimers();
    const send = vi.fn(() => Promise.resolve('later' as const));
    const stop = startSendingVoiceNotes(send);
    await settle();
    stop();
    await vi.advanceTimersByTimeAsync(VOICE_RETRY_MS * 2);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('storageStatus', () => {
  it('reads the status Storage meant', () => {
    expect(storageStatus({ status: 400, statusCode: '409' })).toBe(409);
    expect(storageStatus({ status: 400, statusCode: '403' })).toBe(403);
    expect(storageStatus({ status: 503 })).toBe(503);
    expect(storageStatus({ status: 400, statusCode: 'InvalidKey' })).toBe(400);
    expect(storageStatus({ name: 'StorageUnknownError' })).toBe(0);
  });
});

describe('video notes (DECISIONS 2026-12-28)', () => {
  /** fakeClient's answers, with the bucket each upload went to. */
  const withBuckets = () => {
    const client = fakeClient(() => ({ status: 201 }));
    const buckets: string[] = [];
    const storage = (client.sb as unknown as { storage: { from: (b: string) => unknown } }).storage;
    const from = storage.from;
    storage.from = (bucket: string) => {
      buckets.push(bucket);
      return from(bucket);
    };
    return { ...client, buckets };
  };
  const video = (over: Partial<VoiceNote> = {}) =>
    note({ mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', durationSec: 12, ...over });

  it('a video goes up to video-notes as an .mp4, with the bare container type; its row keeps the codecs', async () => {
    const { sb, ops, uploads, buckets } = withBuckets();
    expect(await send(video(), sb)).toEqual(SENT);
    const path = `${USER}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4`;
    expect(ops[0]?.body).toMatchObject({
      storage_path: path,
      mime_type: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      duration_sec: 12,
    });
    expect(uploads).toEqual([{ path, contentType: 'video/mp4', size: 3 }]);
    expect(buckets).toEqual(['video-notes']);
  });

  it('a WebM video keeps .webm; a voice note still goes to voice-notes', async () => {
    const { sb, uploads, buckets } = withBuckets();
    await send(video({ mimeType: 'video/webm;codecs=vp9,opus' }), sb);
    await send(note(), sb);
    expect(uploads.map((u) => [u.path.split('.').pop(), u.contentType])).toEqual([
      ['webm', 'video/webm'],
      ['m4a', 'audio/mp4'],
    ]);
    expect(buckets).toEqual(['video-notes', 'voice-notes']);
  });

  it("keeps a video up to the video bucket's 3 MiB, and no more", async () => {
    const { MAX_VIDEO_BYTES } = await import('@/shared/videoNote');
    const sendNow = vi.fn(() => Promise.resolve('done' as const));
    const of = (size: number) => ({
      blob: new Blob([new Uint8Array(size)], { type: 'video/mp4' }),
      mimeType: 'video/mp4',
      durationSec: 20,
    });
    expect(await saveVoiceNote(of(MAX_VIDEO_BYTES + 1), sendNow)).toBe('tooLarge');
    expect(await saveVoiceNote(of(MAX_VOICE_BYTES + 1), sendNow)).toBe('saved');
    expect(await saveVoiceNote(of(MAX_VIDEO_BYTES), sendNow)).toBe('saved');
    expect((await waitingVoiceNotes()).map((n) => n.mimeType)).toEqual(['video/mp4', 'video/mp4']);
  });

  it('a type neither bucket takes is never kept', async () => {
    const sendNow = vi.fn(() => Promise.resolve('done' as const));
    const blob = new Blob([new Uint8Array(4)], { type: 'video/quicktime' });
    expect(await saveVoiceNote({ blob, mimeType: 'video/quicktime', durationSec: 5 }, sendNow)).toBe(
      'failed',
    );
    expect(sendNow).not.toHaveBeenCalled();
  });
});

describe('keepAndSend: a recording sent from the feeling sheet (DECISIONS 2026-12-28)', () => {
  const recorded = (durationSec = 4) => ({
    blob: new Blob([new Uint8Array([9, 9])], { type: 'audio/mp4' }),
    mimeType: 'audio/mp4',
    durationSec,
  });

  it('waits for the first try, and says so once the server has taken the note', async () => {
    const { sb, uploads } = fakeClient(() => ({ status: 201 }));
    const landed = vi.fn();
    expect(await keepAndSend(recorded(), landed, () => sendVoiceNotes(sb))).toBe('saved');
    expect(uploads).toHaveLength(1);
    expect(landed).toHaveBeenCalledOnce();
    expect(await waitingVoiceNotes()).toEqual([]);
  });

  it('a note the server refuses (consent withdrawn, the daily cap) never says so', async () => {
    const { sb } = fakeClient(() => ({ status: 400, error: { code: '23514' } }));
    const landed = vi.fn();
    expect(await keepAndSend(recorded(), landed, () => sendVoiceNotes(sb))).toBe('saved');
    expect(landed).not.toHaveBeenCalled();
    expect(await waitingVoiceNotes()).toEqual([]);
  });

  it('a file refused for good never says so either, though its row went in', async () => {
    const { sb } = fakeClient(
      () => ({ status: 201 }),
      () => ({ error: { statusCode: '413' } }),
    );
    const landed = vi.fn();
    expect(await keepAndSend(recorded(), landed, () => sendVoiceNotes(sb))).toBe('saved');
    expect(landed).not.toHaveBeenCalled();
  });

  it('kept on the device only (offline), it says nothing until a later try lands it', async () => {
    const offline = fakeClient(() => ({ status: 0, error: {} }));
    const landed = vi.fn();
    expect(await keepAndSend(recorded(), landed, () => sendVoiceNotes(offline.sb))).toBe('saved');
    expect(landed).not.toHaveBeenCalled();
    expect(await waitingVoiceNotes()).toHaveLength(1);
    const online = fakeClient(() => ({ status: 201 }));
    expect(await sendVoiceNotes(online.sb)).toBe('done');
    expect(landed).toHaveBeenCalledOnce();
    expect(await sendVoiceNotes(online.sb)).toBe('done');
    expect(landed).toHaveBeenCalledOnce();
  });

  it('a first try that never answers is waited for only so long', async () => {
    const landed = vi.fn();
    const never = () => new Promise<never>(() => undefined);
    expect(await keepAndSend(recorded(), landed, never, 5)).toBe('saved');
    expect(landed).not.toHaveBeenCalled();
  });

  it('nothing captured is not kept, sent or said', async () => {
    const send = vi.fn(() => Promise.resolve('done'));
    const landed = vi.fn();
    const empty = { blob: new Blob([], { type: 'audio/mp4' }), mimeType: 'audio/mp4', durationSec: 4 };
    expect(await keepAndSend(empty, landed, send)).toBe('empty');
    expect(send).not.toHaveBeenCalled();
    expect(landed).not.toHaveBeenCalled();
  });
});
