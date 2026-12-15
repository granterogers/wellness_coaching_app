import 'fake-indexeddb/auto';
import { clear } from 'idb-keyval';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asLocalDate } from '@/shared/time';
import type { Answer, QueuedWrite } from '@/shared/queue';

vi.mock('./supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.reject(new Error('unused')),
}));
const { addWrite, onSynced, replay, resetQueueCache, startReplaying, waitingWrites, onQueueChange } =
  await import('./queue');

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
  vi.restoreAllMocks();
});

describe('the queue', () => {
  it("keeps writes the server can't take yet, in order, and sends them later", async () => {
    const offline = vi.fn(() => Promise.resolve<Answer>({ status: 0 }));
    await addWrite(tick('a'), offline);
    await addWrite(tick('b', 'i2'), offline);
    await settle();
    expect(await replay(offline)).toBe('later');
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
    const hold = () => Promise.resolve<Answer>({ status: 0 });
    await addWrite(tick('a'), hold);
    await addWrite(tick('b', 'i2'), hold);
    await addWrite(tick('c', 'i3'), hold);
    await settle();
    const answers: Answer[] = [{ status: 403, code: '42501' }, { status: 401 }];
    expect(await replay(() => Promise.resolve(answers.shift() ?? { status: 200 }))).toBe('auth');
    expect(waitingWrites().map((w) => w.id)).toEqual(['b', 'c']);
    expect(await replay(() => Promise.reject(new Error('Failed to fetch')))).toBe('later');
    expect(waitingWrites().map((w) => w.id)).toEqual(['b', 'c']);
  });

  it('folds writes as it adds them, and tells listeners', async () => {
    const hold = () => Promise.resolve<Answer>({ status: 0 });
    const changed = vi.fn();
    const off = onQueueChange(changed);
    await addWrite(tick('a'), hold);
    await addWrite({ kind: 'untick', id: 'u', itemId: 'i1', day }, hold);
    await settle();
    off();
    expect(waitingWrites()).toEqual([]);
    expect(changed).toHaveBeenCalled();
  });

  it('is per account, and empty when signed out', async () => {
    const hold = () => Promise.resolve<Answer>({ status: 0 });
    await addWrite(tick('a'), hold);
    await settle();
    signIn('u2');
    resetQueueCache();
    expect(waitingWrites()).toEqual([]); // loads in the background
    await settle();
    expect(waitingWrites()).toEqual([]);
    localStorage.clear();
    expect(waitingWrites()).toEqual([]);
    await addWrite(tick('x'), hold); // nobody to queue for
    expect(await replay(hold)).toBe('done');
  });

  it('never sends a write twice when replays overlap', async () => {
    const hold = () => Promise.resolve<Answer>({ status: 0 });
    await addWrite(tick('a'), hold);
    await settle();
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

  it('replays on start, when back online and when visible again', async () => {
    const send = vi.fn(() => Promise.resolve<Answer>({ status: 200 }));
    const stop = startReplaying(send);
    await addWrite(tick('a'), () => Promise.resolve({ status: 0 }));
    await settle();
    dispatchEvent(new Event('online'));
    await settle();
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    stop();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(waitingWrites()).toEqual([]);
  });
});
