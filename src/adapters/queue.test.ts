import 'fake-indexeddb/auto';
import { clear } from 'idb-keyval';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asLocalDate } from '@/shared/time';
import type { Answer, QueuedWrite } from '@/shared/queue';

vi.mock('./supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.reject(new Error('unused')),
}));
const {
  addWrite,
  onSynced,
  replay,
  resetQueueCache,
  RETRY_MS,
  startReplaying,
  waitingWrites,
  onQueueChange,
} = await import('./queue');
const { get } = await import('idb-keyval');

const day = asLocalDate('2026-11-03');
const tick = (id: string, itemId = 'i1'): QueuedWrite => ({
  kind: 'tick',
  id,
  itemId,
  day,
  tz: 'Europe/London',
  status: 'done',
  completedAt: '2026-11-03T08:00:00Z',
});
const signIn = (id: string) => {
  localStorage.setItem('grw-auth', JSON.stringify({ refresh_token: 'r', user: { id } }));
};
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  await clear(); // idb-keyval keeps one store open across tests
  localStorage.clear();
  resetQueueCache();
  signIn('u1');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const hold = () => Promise.resolve<Answer>({ status: 0 });
/** Adds a write while offline and waits for the replay it starts to finish. */
async function addOffline(write: QueuedWrite) {
  expect(await addWrite(write, hold)).toBe(true);
  await replay(hold);
}

describe('the queue', () => {
  it("keeps writes the server can't take yet, in order, and sends them later", async () => {
    await addOffline(tick('a'));
    await addOffline(tick('b', 'i2'));
    expect(await replay(hold)).toBe('later');
    expect(waitingWrites().map((w) => w.id)).toEqual(['a', 'b']);

    resetQueueCache(); // a restart: it comes back from IndexedDB
    const seen: string[] = [];
    const synced = vi.fn();
    const off = onSynced(synced);
    expect(
      await replay((w) => {
        seen.push(w.id);
        return Promise.resolve({ status: 200 });
      }),
    ).toBe('done');
    off();
    expect(seen).toEqual(['a', 'b']);
    expect(waitingWrites()).toEqual([]);
    expect(synced).toHaveBeenCalledTimes(1);
  });

  it('drops what the server refuses for good, stops on auth, and treats a thrown send as offline', async () => {
    await addOffline(tick('a'));
    await addOffline(tick('b', 'i2'));
    await addOffline(tick('c', 'i3'));
    const answers: Answer[] = [{ status: 403, code: '42501' }, { status: 401 }];
    expect(await replay(() => Promise.resolve(answers.shift() ?? { status: 200 }))).toBe('auth');
    expect(waitingWrites().map((w) => w.id)).toEqual(['b', 'c']);
    expect(await replay(() => Promise.reject(new Error('Failed to fetch')))).toBe('later');
    expect(waitingWrites().map((w) => w.id)).toEqual(['b', 'c']);
  });

  it('folds writes as it adds them, and tells listeners', async () => {
    const changed = vi.fn();
    const off = onQueueChange(changed);
    await addOffline(tick('a'));
    await addOffline({ kind: 'untick', id: 'u', itemId: 'i1', day });
    off();
    expect(waitingWrites()).toEqual([]);
    expect(changed).toHaveBeenCalled();
  });

  it('is per account, and empty when signed out', async () => {
    await addOffline(tick('a'));
    signIn('u2');
    resetQueueCache();
    expect(waitingWrites()).toEqual([]); // loads in the background
    await settle();
    expect(waitingWrites()).toEqual([]);
    localStorage.clear();
    expect(waitingWrites()).toEqual([]);
    expect(await addWrite(tick('x'), hold)).toBe(false); // nobody to queue for
    expect(await replay(hold)).toBe('done');
  });

  it('never sends a write twice when replays overlap', async () => {
    await addOffline(tick('a'));
    const send = vi.fn(
      () =>
        new Promise<Answer>((r) =>
          setTimeout(() => {
            r({ status: 200 });
          }, 5),
        ),
    );
    await Promise.all([replay(send), replay(send), replay(send)]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('saves a write tapped while another is on its way, before that one answers', async () => {
    await addOffline(tick('a'));
    let answer: (a: Answer) => void = () => undefined;
    const sent: string[] = [];
    const slow = (w: QueuedWrite) => {
      sent.push(w.id);
      return new Promise<Answer>((r) => {
        answer = r;
      });
    };
    const running = replay(slow);
    await vi.waitFor(() => {
      expect(sent).toEqual(['a']);
    });
    // Undoing the tick on its way can't fold it away: the undo is queued behind it.
    expect(await addWrite({ kind: 'untick', id: 'u', itemId: 'i1', day }, slow)).toBe(true);
    expect(((await get<{ writes: QueuedWrite[] }>('grw-queue:u1'))?.writes ?? []).map((w) => w.id)).toEqual([
      'a',
      'u',
    ]);
    answer({ status: 200 });
    await vi.waitFor(() => {
      expect(sent).toEqual(['a', 'u']);
    });
    answer({ status: 204 });
    expect(await running).toBe('done');
    expect(waitingWrites()).toEqual([]);
  });

  it('notes when the server first failed on a write, and drops it once it has failed for days', async () => {
    await addOffline(tick('a'));
    expect(await replay(() => Promise.resolve({ status: 500, code: 'XX000' }))).toBe('later');
    const first = waitingWrites()[0]?.failedSince;
    expect(first).toEqual(expect.any(String));
    expect(await replay(() => Promise.resolve({ status: 500, code: 'XX000' }))).toBe('later');
    expect(waitingWrites()[0]?.failedSince).toBe(first);
    vi.useFakeTimers({ now: Date.parse(first ?? '') + 4 * 24 * 60 * 60 * 1000, toFake: ['Date'] });
    expect(await replay(() => Promise.resolve({ status: 500, code: 'XX000' }))).toBe('done');
    vi.useRealTimers();
    expect(waitingWrites()).toEqual([]);
  });

  it('stops, and writes nothing back, when the account signs out mid-replay', async () => {
    await addOffline(tick('a'));
    await addOffline(tick('b', 'i2'));
    const sent: string[] = [];
    const result = await replay((w) => {
      sent.push(w.id);
      localStorage.clear(); // signed out while this one was on its way
      return Promise.resolve({ status: 200 });
    });
    expect(result).toBe('done');
    expect(sent).toEqual(['a']);
    expect(await get('grw-queue:u1')).toEqual(expect.objectContaining({ sending: 'a' }));
  });

  it('a slow background load never hides a write saved meanwhile', async () => {
    resetQueueCache();
    expect(waitingWrites()).toEqual([]); // starts a background load of the empty queue
    await addOffline(tick('a'));
    await settle();
    expect(waitingWrites().map((w) => w.id)).toEqual(['a']);
  });

  it('retries on a timer while the server asks to wait, and replays after a later sign-in', async () => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const answers: Answer[] = [{ status: 503 }];
    const send = vi.fn(() => Promise.resolve<Answer>(answers.shift() ?? { status: 200 }));
    const stop = startReplaying(send);
    await vi.advanceTimersByTimeAsync(0);
    signIn('u1'); // signs in during this page load, without a reload
    await addOffline(tick('a'));
    expect(send).toHaveBeenCalledTimes(0);
    dispatchEvent(new Event('online'));
    await vi.waitFor(() => {
      expect(send).toHaveBeenCalledTimes(1); // 503: wait
    });
    await replay(hold); // let that round finish (offline: nothing more is sent)
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    await vi.waitFor(() => {
      expect(waitingWrites()).toEqual([]);
    });
    expect(send).toHaveBeenCalledTimes(2);
    stop();
  });

  it('replays on start, when back online and when visible again', async () => {
    const send = vi.fn(() => Promise.resolve<Answer>({ status: 200 }));
    const stop = startReplaying(send);
    await addOffline(tick('a'));
    dispatchEvent(new Event('online'));
    await vi.waitFor(() => {
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'u1');
    });
    await addOffline(tick('b', 'i2'));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => {
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), 'u1');
    });
    stop();
    await vi.waitFor(() => {
      expect(waitingWrites()).toEqual([]);
    });
  });
});
