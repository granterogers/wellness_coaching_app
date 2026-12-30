import { useEffect, useRef, useSyncExternalStore } from 'react';
import { localUserId } from '@/adapters/auth';
import { onDropped } from '@/adapters/queue';
import { queryClient } from '@/app/queryClient';
import type { Consent } from '@/shared/consent';
import { refusalOf, type QueuedWrite, type Refusal } from '@/shared/queue';
import { useMe, type MeData } from './me/data';

/**
 * Writes the queue dropped because the server refused them, so the screen that made one can say
 * why its change didn't stay (the screen then shows the server's view again). Kept in memory for
 * the signed-in account: a refusal no screen has shown yet waits for one that makes that kind of
 * write (Today: ticks, feelings, rest days; Week: reflections).
 *
 * A refusal that says logging is closed is also remembered for this page load, so Today and Week
 * stop offering new entries (there is no other signal for an ended link on the client). Giving the
 * health-data consent again (seen in Me's data, from this device or another) forgets it.
 */
export interface Refused {
  write: QueuedWrite;
  reason: Refusal;
  /** When it was refused (device clock, ms). */
  at: number;
}

type Kind = QueuedWrite['kind'];

/** A refusal no screen has shown by then is dropped: later, it would come without context. */
export const REFUSAL_TTL_MS = 2 * 60 * 1000;

let owner: string | null = null;
let waiting: Refused[] = [];
let closedAt: number | null = null;
/** Whether the health-data consent was granted when Me's data last changed. */
let healthWas: boolean | undefined;
const listeners = new Set<() => void>();

function notify() {
  for (const l of listeners) l();
}

function forAccount(userId: string | null) {
  if (userId === owner) return;
  owner = userId;
  waiting = [];
  closedAt = null;
  healthWas = undefined;
}

/** Records a dropped write for `userId` (the account whose queue it was). */
export function noteRefused(refused: Refused, userId: string): void {
  forAccount(userId);
  waiting.push(refused);
  if (refused.reason === 'logging-closed') closedAt = refused.at;
  notify();
}

/** Called when the health-data consent is seen: given again after a withdrawal reopens logging. */
export function noteHealthConsent(granted: boolean | undefined, userId: string): void {
  forAccount(userId);
  const reopened = granted === true && healthWas === false && closedAt !== null;
  healthWas = granted;
  if (reopened) {
    closedAt = null;
    notify();
  }
}

queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'added' && event.type !== 'updated') return;
  const [scope, userId, name] = event.query.queryKey as unknown[];
  if (scope !== 'client' || name !== 'me' || typeof userId !== 'string' || userId !== localUserId()) return;
  const data = event.query.state.data as MeData | undefined;
  if (!data) return;
  // Loaded: a consent never answered counts as not given (onboarding's "Later").
  noteHealthConsent(data.consents.find((c) => c.kind === 'health_data')?.granted ?? false, userId);
});

onDropped((write, answer, userId) => {
  noteRefused({ write, reason: refusalOf(write, answer), at: Date.now() }, userId);
});

/**
 * Takes the waiting refusals of these kinds and returns the one to show: the latest that says
 * something specific, else the latest. Null when none waits.
 */
export function takeRefused(kinds: readonly Kind[], now: number = Date.now()): Refused | null {
  forAccount(localUserId());
  waiting = waiting.filter((r) => now - r.at < REFUSAL_TTL_MS);
  const mine = waiting.filter((r) => kinds.includes(r.write.kind));
  if (mine.length === 0) return null;
  waiting = waiting.filter((r) => !kinds.includes(r.write.kind));
  return mine.findLast((r) => r.reason !== 'other') ?? (mine.at(-1) as Refused);
}

/** When this account's logging was last refused as closed on this page load, if it was. */
function closedSince(): number | null {
  return owner === localUserId() ? closedAt : null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Why logging is closed, if it is: the health-data consent is withdrawn (known), or the server
 * refused a write as closed (cause unknown here, e.g. coaching ended).
 */
export type Closed = 'consent' | 'refused' | null;

export function loggingClosed(health: Consent | undefined, refusedAt: number | null): Closed {
  if (health && !health.granted) return 'consent';
  return refusedAt === null ? null : 'refused';
}

/** Whether, and why, logging is closed for the signed-in client, as far as this device knows. */
export function useLoggingClosed(): Closed {
  const refusedAt = useSyncExternalStore(subscribe, closedSince, closedSince);
  const health = useMe().data?.consents.find((c) => c.kind === 'health_data');
  return loggingClosed(health, refusedAt);
}

/**
 * Calls `handle` with each refusal of these kinds: one waiting when the screen opens, then each as
 * it happens. `kinds` should be a constant.
 */
export function useRefused(kinds: readonly Kind[], handle: (refused: Refused) => void): void {
  const latest = useRef(handle);
  useEffect(() => {
    latest.current = handle;
  });
  useEffect(() => {
    const check = () => {
      const refused = takeRefused(kinds);
      if (refused) latest.current(refused);
    };
    check();
    return subscribe(check);
  }, [kinds]);
}

/** The copy key for each reason. */
export const REFUSED_COPY = {
  'rest-allowance': 'ui.refused.restAllowance',
  'logging-closed': 'ui.refused.loggingClosed',
  'programme-changed': 'ui.refused.programmeChanged',
  'question-changed': 'ui.refused.questionChanged',
  other: 'ui.refused.other',
} as const satisfies Record<Refusal, string>;

/** For tests: forget everything. */
export function resetRefused(): void {
  owner = null;
  waiting = [];
  closedAt = null;
  healthWas = undefined;
}
