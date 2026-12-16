import 'fake-indexeddb/auto';
import { clear } from 'idb-keyval';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.reject(new Error('unused')),
}));
import type { VoiceNote } from './voiceOutbox';

const { saveVoiceNote, sendVoiceNote, sendVoiceNotes, storageStatus, waitingVoiceNotes } =
  await import('./voiceOutbox');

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
  audio: new Uint8Array([1, 2, 3]).buffer,
  recordedAt: '2026-12-16T09:00:00Z',
  ...over,
});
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
    expect(await sendVoiceNote(note(), USER, sb)).toBe('sent');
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
    expect(await sendVoiceNote(note(), USER, sb)).toBe('sent');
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
    expect(await sendVoiceNote(note(), USER, sb)).toBe('sent');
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
    expect(await sendVoiceNote(note(), USER, sb)).toBe('sent');
    expect(uploads).toEqual([]);
  });

  it('a row the server refuses (no consent, logging closed, the daily cap) is dropped', async () => {
    for (const error of [{ code: '42501' }, { code: '23514' }]) {
      const { sb, uploads } = fakeClient(() => ({ status: error.code === '42501' ? 403 : 400, error }));
      expect(await sendVoiceNote(note(), USER, sb)).toBe('drop');
      expect(uploads).toEqual([]);
    }
  });

  it('no answer (offline) waits for later', async () => {
    const { sb } = fakeClient(() => ({ status: 0, error: {} }));
    expect(await sendVoiceNote(note(), USER, sb)).toBe('later');
    const offlineUpload = fakeClient(
      () => ({ status: 201 }),
      () => ({ error: { name: 'StorageUnknownError' } }),
    );
    expect(await sendVoiceNote(note(), USER, offlineUpload.sb)).toBe('later');
  });

  it('a file refused for good takes its row with it, so the coach never gets a silent note', async () => {
    const { sb, ops } = fakeClient(
      () => ({ status: 201 }),
      () => ({ error: { status: 400, statusCode: '403' } }),
    );
    expect(await sendVoiceNote(note(), USER, sb)).toBe('drop');
    expect(ops.map((o) => o.action)).toEqual(['insert', 'delete']);
    expect(ops[1]?.filters).toEqual([['client_generated_id', note().id]]);
  });

  it('drops a type the bucket would refuse without asking the server', async () => {
    const { sb, ops } = fakeClient(() => ({ status: 201 }));
    expect(await sendVoiceNote(note({ mimeType: 'audio/ogg' }), USER, sb)).toBe('drop');
    expect(ops).toEqual([]);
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
    ).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    const [saved] = await waitingVoiceNotes();
    expect(saved).toMatchObject({ mimeType: 'audio/webm;codecs=opus', durationSec: 4 });
    expect(saved?.audio.byteLength).toBe(2);
  });

  it('keeps nothing for a type the bucket refuses, or with nobody signed in', async () => {
    const send = vi.fn(() => Promise.resolve('done'));
    expect(
      await saveVoiceNote({ blob: blob('audio/ogg'), mimeType: 'audio/ogg', durationSec: 4 }, send),
    ).toBe(false);
    localStorage.clear();
    expect(
      await saveVoiceNote({ blob: blob('audio/mp4'), mimeType: 'audio/mp4', durationSec: 4 }, send),
    ).toBe(false);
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
    expect(left[0]).toMatchObject({ faults: 1 });
    expect(left[0]?.failedSince).toEqual(expect.any(String));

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

  it('does nothing with nobody signed in', async () => {
    localStorage.clear();
    const { sb, ops } = fakeClient(() => ({ status: 201 }));
    expect(await sendVoiceNotes(sb)).toBe('done');
    expect(ops).toEqual([]);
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
