import { get, set } from 'idb-keyval';
import {
  afterAttempt,
  enqueue,
  nextRelease,
  nextToSend,
  outcome,
  type Answer,
  type QueuedWrite,
} from '@/shared/queue';
import { localUserId } from './auth';

/**
 * The offline write queue (brief §8), stored in IndexedDB per account so it survives reloads and
 * restarts. Screens add writes and read the waiting ones (to show "Saved on this device"); replay
 * sends them in order (per practice and day; a held write lets others go past it). Rules about folding writes and reading answers live in src/shared/queue.ts.
 * Signing out clears it with every other local store (clearLocalData).
 *
 * Two locks, held across tabs where the browser has Web Locks:
 * - `grw-queue` guards each read-modify-write of the stored queue, and is never held across a
 *   request, so a write tapped while one is on its way is saved at once;
 * - `grw-replay` lets one replay run at a time, so a write is never sent twice at once.
 * The write on its way is recorded with the queue (`sending`), so nothing folds into it meanwhile.
 */
export type Sender = (write: QueuedWrite, userId: string) => Promise<Answer>;

interface Stored {
  writes: QueuedWrite[];
  /** The id of the write on its way to the server, if any. */
  sending: string | null;
}
const NONE: Stored = { writes: [], sending: null };
const EMPTY: QueuedWrite[] = [];

const storeKey = (userId: string) => `grw-queue:${userId}`;
let cache: { userId: string; writes: QueuedWrite[] } | null = null;
/** Bumped on every change, so a slow background load never overwrites a newer queue. */
let version = 0;
let loading: string | null = null;
const listeners = new Set<() => void>();
const syncedListeners = new Set<() => void>();
type SentListener = (write: QueuedWrite, userId: string) => void | Promise<void>;
const sentListeners = new Set<SentListener>();
type DroppedListener = (write: QueuedWrite, answer: Answer, userId: string) => void;
const droppedListeners = new Set<DroppedListener>();

// Other tabs hear about changes, so their "Saved on this device" marks and data stay current.
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('grw-queue');
(channel as { unref?: () => void } | null)?.unref?.(); // Node (tests) only: don't hold the process
if (channel)
  channel.onmessage = (event: MessageEvent) => {
    if (event.data === 'changed') {
      cache = null;
      version++;
      notify();
    } else if (event.data === 'synced') synced();
  };

function notify() {
  for (const l of listeners) l();
}
function synced() {
  for (const l of syncedListeners) l();
}

async function read(userId: string): Promise<Stored> {
  const stored = await get<Stored>(storeKey(userId)).catch(() => undefined);
  return stored ?? NONE;
}

/** Loads the queue into memory in the background, unless something newer lands first. */
function loadInBackground(userId: string) {
  if (loading === userId) return;
  loading = userId;
  const started = version;
  void read(userId).then((stored) => {
    if (loading === userId) loading = null;
    if (localUserId() !== userId) return;
    if (version !== started) {
      // Something changed meanwhile: this answer may be stale. Load again if nothing newer
      // landed in memory (another tab's change only clears it), or this tab would stay empty.
      if (cache?.userId !== userId) loadInBackground(userId);
      return;
    }
    cache = { userId, writes: stored.writes };
    version++;
    notify();
  });
}

function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && 'locks' in navigator
    ? navigator.locks.request(name, () => task())
    : task();
}

// In this tab, changes run one after another; across tabs, under `grw-queue`.
let chain: Promise<unknown> = Promise.resolve();
/**
 * Changes the stored queue for `userId`. Returns the new state, or null when that account is no
 * longer signed in here (nothing is written back after a sign-out).
 */
function change(userId: string, edit: (s: Stored) => Stored): Promise<Stored | null> {
  const run = () =>
    withLock('grw-queue', async () => {
      if (localUserId() !== userId) return null;
      const before = await read(userId);
      const after = edit(before);
      if (localUserId() !== userId) return null;
      cache = { userId, writes: after.writes };
      version++;
      notify();
      if (after !== before) {
        await set(storeKey(userId), after).catch(() => undefined);
        channel?.postMessage('changed');
      }
      return after;
    });
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}

/** The waiting writes, for useSyncExternalStore. Loads them on first use. */
export function waitingWrites(): QueuedWrite[] {
  const userId = localUserId();
  if (!userId) return EMPTY;
  if (cache?.userId !== userId) {
    loadInBackground(userId);
    return EMPTY;
  }
  return cache.writes;
}

export function onQueueChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Called after a replay sent at least one write (in any tab), so screens can refetch. */
export function onSynced(listener: () => void): () => void {
  syncedListeners.add(listener);
  return () => syncedListeners.delete(listener);
}

/**
 * Called in this tab when the server accepted a write, just before it leaves the queue (which
 * waits for it), so a screen can put it into its cached data first and never flash the state from
 * before the write.
 */
export function onSent(listener: SentListener): () => void {
  sentListeners.add(listener);
  return () => sentListeners.delete(listener);
}

/**
 * Called in this tab when a write is dropped for good (the server refused it, or kept failing on
 * it for days), or landed only in part (`answer.partial`), once it has left the queue, with the
 * server's answer, so the screen that made it can say why its change didn't stay.
 */
export function onDropped(listener: DroppedListener): () => void {
  droppedListeners.add(listener);
  return () => droppedListeners.delete(listener);
}

/**
 * Adds a write (folding it into what's waiting) and tries to send straight away. Resolves to
 * whether it was saved: false only when nobody is signed in here.
 */
export async function addWrite(write: QueuedWrite, send: Sender): Promise<boolean> {
  const userId = localUserId();
  if (!userId) return false;
  const saved = await change(userId, (s) => ({ ...s, writes: enqueue(s.writes, write, s.sending) }));
  if (!saved) return false;
  void replay(send);
  return true;
}

/**
 * Takes a waiting write back out of the queue (an undo of a held write). Resolves to false when
 * it can't: it is on its way, already sent, may have reached the server (`tried`: then its undo
 * must be sent), or nobody is signed in.
 */
export async function cancelWrite(id: string): Promise<boolean> {
  const userId = localUserId();
  if (!userId) return false;
  let found = false;
  await change(userId, (s) => {
    if (s.sending === id || !s.writes.some((w) => w.id === id && !w.tried)) return s;
    found = true;
    return { ...s, writes: s.writes.filter((w) => w.id !== id) };
  });
  return found;
}

/**
 * Holds a waiting write until `until`, or lets it go now with null. Does nothing once it is on
 * its way, sent, or tried.
 */
export async function holdWrite(id: string, until: Date | null): Promise<void> {
  const userId = localUserId();
  if (!userId) return;
  await change(userId, (s) => {
    if (s.sending === id || !s.writes.some((w) => w.id === id && !w.tried)) return s;
    const writes = s.writes.map((w) => {
      if (w.id !== id) return w;
      const next = { ...w };
      if (until) next.holdUntil = until.toISOString();
      else delete next.holdUntil;
      return next;
    });
    return { ...s, writes };
  });
  if (latestSend) void replay(latestSend);
}

// One timer wakes replay when the earliest held write may go.
let wakeTimer: ReturnType<typeof setTimeout> | null = null;
function wakeAt(at: number | null) {
  if (wakeTimer !== null) clearTimeout(wakeTimer);
  wakeTimer = null;
  if (at === null) return;
  wakeTimer = setTimeout(
    () => {
      wakeTimer = null;
      if (latestSend) void replay(latestSend);
    },
    Math.max(0, at - Date.now()),
  );
}

export type ReplayResult = 'done' | 'later' | 'auth';

/**
 * Sends waiting writes (in order for each practice and day, past held ones about something else)
 * until none can go, the server asks to wait, or the account changes.
 */
async function drain(send: Sender, userId: string): Promise<ReplayResult> {
  let sent = 0;
  let result: ReplayResult = 'done';
  let held: number | null = null;
  for (;;) {
    let head: QueuedWrite | undefined;
    const marked = await change(userId, (s) => {
      // Only one replay runs at a time, so a `sending` left here is from a tab that closed
      // mid-request: that write may have reached the server.
      const writes = s.sending
        ? s.writes.map((w) => (w.id === s.sending ? { ...w, tried: true } : w))
        : s.writes;
      head = nextToSend(writes);
      held = nextRelease(writes);
      return head ? { writes, sending: head.id } : s.sending ? { writes, sending: null } : s;
    });
    if (!marked || !head) break;
    const answer = await send(head, userId).catch((): Answer => ({ status: 0 }));
    const next = outcome(answer, head);
    if (next === 'sent')
      await Promise.all(
        [...sentListeners].map((l) => Promise.resolve(l(head as QueuedWrite, userId)).catch(() => undefined)),
      );
    const settled = await change(userId, (s) => {
      const writes =
        next === 'sent' || next === 'drop'
          ? s.writes.filter((w) => w.id !== head?.id)
          : s.writes.map((w) => (w.id === head?.id ? afterAttempt(w, answer) : w));
      return { writes, sending: null };
    });
    if (!settled) break; // signed out meanwhile
    // A write that landed only in part (a check-in answer refused) tells the screen as a refusal.
    if (next === 'drop' || (next === 'sent' && answer.partial))
      for (const l of droppedListeners) {
        try {
          l(head, answer, userId);
        } catch {
          // A screen's listener never holds up the queue.
        }
      }
    if (next === 'later' || next === 'auth') {
      result = next;
      break;
    }
    sent++;
  }
  if (result === 'done') wakeAt(held);
  if (sent > 0) {
    synced();
    channel?.postMessage('synced');
  }
  return result;
}

let running: Promise<ReplayResult> | null = null;
let again = false;
/** The running replay has made its last check for another round. */
let finishing = false;
let latestSend: Sender | null = null;
/** The sender from the latest replay call (rounds asked for later use the newest). */
function latestSender(fallback: Sender): Sender {
  return latestSend ?? fallback;
}
/** Whether a replay was asked for while this round ran (and clears the request). */
function anotherRound(): boolean {
  const asked = again;
  again = false;
  return asked;
}

/**
 * Sends waiting writes (see drain) until none can go or the server asks to wait. A write the
 * server will never accept is dropped (the next refetch shows the truth). Safe to call often: a
 * call while a replay runs makes that replay go round once more when it ends (the network may be
 * back by then), with the latest sender, and resolves with that last round's result.
 */
export function replay(send: Sender): Promise<ReplayResult> {
  latestSend = send;
  if (running) {
    // Past its last check for another round: start a fresh replay once it has ended.
    if (finishing) return running.then(() => replay(send));
    again = true;
    return running;
  }
  again = false;
  finishing = false;
  running = (async () => {
    try {
      let result: ReplayResult = 'done';
      do {
        const userId = localUserId();
        if (!userId) break;
        const sender = latestSender(send);
        result = await withLock('grw-replay', () => drain(sender, userId));
      } while (anotherRound());
      return result;
    } finally {
      finishing = true;
    }
  })().finally(() => {
    running = null;
    finishing = false;
  });
  return running;
}

/** How long to wait before trying again after the server asked to wait or the session lapsed. */
export const RETRY_MS = 30_000;

/**
 * Replays when the app opens, comes back online, or becomes visible again (brief §8), and again
 * after RETRY_MS while the server asks to wait. Runs whether or not anyone is signed in yet: a
 * replay with nobody signed in does nothing, and a sign-in later in this page load is covered.
 */
export function startReplaying(send: Sender): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const go = () => {
    void replay(send).then((result) => {
      if (result !== 'done' && timer === null)
        timer = setTimeout(() => {
          timer = null;
          go();
        }, RETRY_MS);
    });
  };
  const visible = () => {
    if (document.visibilityState === 'visible') go();
  };
  go();
  addEventListener('online', go);
  document.addEventListener('visibilitychange', visible);
  return () => {
    if (timer !== null) clearTimeout(timer);
    removeEventListener('online', go);
    document.removeEventListener('visibilitychange', visible);
  };
}

/** For tests: forget the in-memory copy. */
export function resetQueueCache(): void {
  cache = null;
  loading = null;
  version++;
}
