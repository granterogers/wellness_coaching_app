import { get, set } from 'idb-keyval';
import { enqueue, outcome, type Answer, type QueuedWrite } from '@/shared/queue';
import { localUserId } from './auth';

/**
 * The offline write queue (brief §8), stored in IndexedDB per account so it survives reloads and
 * restarts. Screens add writes and read the waiting ones (to show "Saved on this device"); replay
 * sends them in order. Rules about folding writes and reading answers live in src/shared/queue.ts.
 * Signing out clears it with every other local store (clearLocalData).
 */
export type Sender = (write: QueuedWrite) => Promise<Answer>;

const storeKey = (userId: string) => `grw-queue:${userId}`;
let cache: { userId: string; writes: QueuedWrite[] } | null = null;
const listeners = new Set<() => void>();
const syncedListeners = new Set<() => void>();
const EMPTY: QueuedWrite[] = [];

function notify() {
  for (const l of listeners) l();
}

async function load(userId: string): Promise<QueuedWrite[]> {
  if (cache?.userId === userId) return cache.writes;
  const stored = (await get<QueuedWrite[]>(storeKey(userId)).catch(() => undefined)) ?? [];
  cache = { userId, writes: stored };
  notify();
  return stored;
}

async function save(userId: string, writes: QueuedWrite[]): Promise<void> {
  cache = { userId, writes };
  notify();
  await set(storeKey(userId), writes).catch(() => undefined);
}

/** The waiting writes, for useSyncExternalStore. Loads them on first use. */
export function waitingWrites(): QueuedWrite[] {
  const userId = localUserId();
  if (!userId) return EMPTY;
  if (cache?.userId !== userId) {
    void load(userId);
    return EMPTY;
  }
  return cache.writes;
}

export function onQueueChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Called after a replay sent at least one write, so screens can refetch. */
export function onSynced(listener: () => void): () => void {
  syncedListeners.add(listener);
  return () => syncedListeners.delete(listener);
}

// One change at a time, in this tab and (where the browser has Web Locks) across tabs, so two
// replays never send the same write twice or lose a write added meanwhile.
let chain: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = () =>
    typeof navigator !== 'undefined' && 'locks' in navigator
      ? navigator.locks.request('grw-queue', () => task())
      : task();
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}

/** Adds a write (folding it into what's waiting) and tries to send straight away. */
export async function addWrite(write: QueuedWrite, send: Sender): Promise<void> {
  const userId = localUserId();
  if (!userId) return;
  await exclusive(async () => {
    cache = null; // another tab may have changed it
    await save(userId, enqueue(await load(userId), write));
  });
  void replay(send);
}

export type ReplayResult = 'done' | 'later' | 'auth';

/**
 * Sends waiting writes in order until the queue is empty or the server asks to wait. A write the
 * server will never accept is dropped (the next refetch shows the truth). Safe to call often.
 */
export function replay(send: Sender): Promise<ReplayResult> {
  const userId = localUserId();
  if (!userId) return Promise.resolve('done');
  return exclusive(async () => {
    cache = null;
    let writes = await load(userId);
    let sent = 0;
    let result: ReplayResult = 'done';
    while (writes.length > 0) {
      const [head, ...rest] = writes as [QueuedWrite, ...QueuedWrite[]];
      const answer = await send(head).catch((): Answer => ({ status: 0 }));
      const next = outcome(answer);
      if (next === 'later' || next === 'auth') {
        result = next;
        break;
      }
      writes = rest;
      await save(userId, writes);
      sent++;
    }
    if (sent > 0) for (const l of syncedListeners) l();
    return result;
  });
}

/** Replays when the app opens, comes back online, or becomes visible again (brief §8). */
export function startReplaying(send: Sender): () => void {
  const go = () => void replay(send);
  const visible = () => {
    if (document.visibilityState === 'visible') go();
  };
  go();
  addEventListener('online', go);
  document.addEventListener('visibilitychange', visible);
  return () => {
    removeEventListener('online', go);
    document.removeEventListener('visibilitychange', visible);
  };
}

/** For tests: forget the in-memory copy. */
export function resetQueueCache(): void {
  cache = null;
}
