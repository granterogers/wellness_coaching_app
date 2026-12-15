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
  cancelWrite,
  holdWrite,
  onSent,
  onSynced,
  replay,
  resetQueueCache,
  RETRY_MS,
  startReplaying,
  waitingWrites,
  onQueueChange,
} = await import('./queue');
const { get } = await import('idb-keyval');
const { GIVE_UP_AFTER_FAULTS, GIVE_UP_AFTER_MS } = await import('@/shared/queue');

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

  it('tells listeners about each accepted write while it is still waiting, and not about others', async () => {
    await addOffline(tick('a'));
    await addOffline(tick('b', 'i2'));
    const seen: { id: string; stillWaiting: boolean }[] = [];
    const off = onSent(async (w, userId) => {
      expect(userId).toBe('u1');
      await settle(); // the queue waits for the listener before the write leaves
      seen.push({ id: w.id, stillWaiting: waitingWrites().some((x) => x.id === w.id) });
    });
    const answers: Answer[] = [{ status: 403, code: '42501' }];
    await replay(() => Promise.resolve(answers.shift() ?? { status: 201 }));
    off();
    expect(seen).toEqual([{ id: 'b', stillWaiting: true }]);
  });

  it('holds a write until its time, sends others past it, and wakes to send it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-11-03T09:00:00Z'));
    const seen: string[] = [];
    const ok = (w: QueuedWrite) => {
      seen.push(w.id);
      return Promise.resolve<Answer>({ status: 200 });
    };
    const held: QueuedWrite = {
      kind: 'untick',
      id: 'u',
      itemId: 'i1',
      day,
      holdUntil: '2026-11-03T09:00:05Z',
    };
    await addWrite(held, ok);
    await addWrite(tick('b', 'i2'), ok);
    await replay(ok);
    expect(seen).toEqual(['b']);
    expect(waitingWrites().map((w) => w.id)).toEqual(['u']);
    await vi.advanceTimersByTimeAsync(4999);
    expect(seen).toEqual(['b']);
    await vi.advanceTimersByTimeAsync(1);
    // IndexedDB answers on real ticks: wait for the woken replay to finish.
    await vi.waitFor(() => {
      expect(seen).toEqual(['b', 'u']);
    });
    expect(waitingWrites()).toEqual([]);
  });

  it('cancels or releases a held write, but never one already sent', async () => {
    const seen: string[] = [];
    const ok = (w: QueuedWrite) => {
      seen.push(w.id);
      return Promise.resolve<Answer>({ status: 200 });
    };
    const until = new Date(Date.now() + 60_000).toISOString();
    await addWrite({ kind: 'untick', id: 'u', itemId: 'i1', day, holdUntil: until }, ok);
    await addWrite({ kind: 'untick', id: 'v', itemId: 'i2', day, holdUntil: until }, ok);
    await replay(ok);
    expect(await cancelWrite('u')).toBe(true);
    expect(await cancelWrite('u')).toBe(false);
    await holdWrite('v', new Date(Date.now() + 120_000)); // still held
    await replay(ok);
    expect(seen).toEqual([]);
    await holdWrite('v', null);
    await replay(ok);
    expect(seen).toEqual(['v']);
    expect(await cancelWrite('v')).toBe(false);
    await holdWrite('v', null); // gone: nothing to do
    expect(waitingWrites()).toEqual([]);
  });

  it('never cancels or re-holds a write on its way, or one that may have reached the server', async () => {
    let answer: (a: Answer) => void = () => {};
    const slow = () =>
      new Promise<Answer>((resolve) => {
        answer = resolve;
      });
    await addWrite({ kind: 'untick', id: 'u', itemId: 'i1', day }, slow);
    await vi.waitFor(() => {
      expect(waitingWrites().map((w) => w.id)).toEqual(['u']);
    });
    expect(await cancelWrite('u')).toBe(false); // on its way
    await holdWrite('u', new Date(Date.now() + 60_000));
    expect(waitingWrites()[0]?.holdUntil).toBeUndefined();
    answer({ status: 0 }); // no answer: it may have arrived
    await replay(hold);
    expect(waitingWrites()[0]?.tried).toBe(true);
    expect(await cancelWrite('u')).toBe(false);
    await holdWrite('u', new Date(Date.now() + 60_000));
    expect(waitingWrites()[0]?.holdUntil).toBeUndefined();
    // Let any send still waiting on the slow sender finish, so nothing leaks into the next test.
    answer({ status: 200 });
    await replay(() => Promise.resolve<Answer>({ status: 200 }));
    expect(waitingWrites()).toEqual([]);
  });

  it('treats a write left marked as sending by a closed tab as tried', async () => {
    const { set } = await import('idb-keyval');
    const past = new Date(Date.now() - 1000).toISOString();
    await set('grw-queue:u1', {
      writes: [{ kind: 'untick', id: 'x', itemId: 'i1', day, holdUntil: past }, tick('s', 'i2')],
      sending: 's',
    });
    resetQueueCache();
    let triedWhenFirstSent: boolean | undefined;
    await replay((w) => {
      if (w.id === 'x') triedWhenFirstSent = waitingWrites().find((x) => x.id === 's')?.tried;
      return Promise.resolve<Answer>({ status: 200 });
    });
    expect(triedWhenFirstSent).toBe(true);
    expect(waitingWrites()).toEqual([]);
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
    // Refused before it could do anything (the session needs renewing), so never tried: the
    // undo just cancels it.
    const expired = () => Promise.resolve<Answer>({ status: 401 });
    expect(await addWrite(tick('a'), expired)).toBe(true);
    expect(await replay(expired)).toBe('auth');
    expect(waitingWrites()[0]?.tried).toBeUndefined();
    expect(await addWrite({ kind: 'untick', id: 'u', itemId: 'i1', day }, expired)).toBe(true);
    await replay(expired);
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

  it('counts server faults on a write, and drops it once they have gone on for days', async () => {
    await addOffline(tick('a'));
    const fault = () => Promise.resolve<Answer>({ status: 500, code: 'XX000' });
    for (let i = 1; i < GIVE_UP_AFTER_FAULTS; i++) expect(await replay(fault)).toBe('later');
    const [waiting] = waitingWrites();
    expect(waiting?.faults).toBe(GIVE_UP_AFTER_FAULTS - 1);
    expect(waiting?.tried).toBe(true);
    const first = waiting?.failedSince ?? '';
    vi.useFakeTimers({ now: Date.parse(first) + GIVE_UP_AFTER_MS, toFake: ['Date'] });
    expect(await replay(fault)).toBe('done');
    vi.useRealTimers();
    expect(waitingWrites()).toEqual([]);
  });

  it('marks a write that got no answer as tried, so undoing it is still sent', async () => {
    await addOffline(tick('a')); // sent once, no answer: the server may have it
    expect(waitingWrites()[0]?.tried).toBe(true);
    await addOffline({ kind: 'untick', id: 'u', itemId: 'i1', day });
    expect(waitingWrites().map((w) => w.id)).toEqual(['u']);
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
