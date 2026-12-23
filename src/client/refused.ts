import { useEffect, useRef, useSyncExternalStore } from 'react';
import { localUserId } from '@/adapters/auth';
import { onDropped } from '@/adapters/queue';
import type { Consent } from '@/shared/consent';
import { refusalOf, type QueuedWrite, type Refusal } from '@/shared/queue';
import { useMe } from './me/data';

/**
 * Writes the queue dropped because the server refused them, so the screen that made one can say
 * why its change didn't stay (the screen then shows the server's view again). Kept in memory for
 * the signed-in account: a refusal no screen has shown yet waits for one that makes that kind of
 * write (Today: ticks, feelings, rest days; Week: reflections).
 *
 * A refusal that says logging is closed is also remembered for this page load, so Week can hide
 * the reflection form (there is no other signal for an ended link on the client).
 */
export interface Refused {
  write: QueuedWrite;
  reason: Refusal;
  /** When it was refused (device clock, ms). */
  at: number;
}

type Kind = QueuedWrite['kind'];

let owner: string | null = null;
let waiting: Refused[] = [];
let closedAt: number | null = null;
const listeners = new Set<() => void>();

function forAccount(userId: string | null) {
  if (userId === owner) return;
  owner = userId;
  waiting = [];
  closedAt = null;
}

/** Records a dropped write for `userId` (the account whose queue it was). */
export function noteRefused(refused: Refused, userId: string): void {
  forAccount(userId);
  waiting.push(refused);
  if (refused.reason === 'logging-closed') closedAt = refused.at;
  for (const l of listeners) l();
}

onDropped((write, answer, userId) => {
  noteRefused({ write, reason: refusalOf(write, answer), at: Date.now() }, userId);
});

/**
 * Takes the waiting refusals of these kinds and returns the one to show: the latest that says
 * something specific, else the latest. Null when none waits.
 */
export function takeRefused(kinds: readonly Kind[]): Refused | null {
  forAccount(localUserId());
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
 * Whether logging is closed: the health-data consent is withdrawn, or the server refused a write
 * as closed (an ended link) since that consent was last given.
 */
export function loggingClosed(health: Consent | undefined, refusedAt: number | null): boolean {
  if (health && !health.granted) return true;
  if (refusedAt === null) return false;
  const given = health?.granted_at ? Date.parse(health.granted_at) : Number.NaN;
  return !(given > refusedAt);
}

/** Whether logging is closed for the signed-in client, as far as this device knows. */
export function useLoggingClosed(): boolean {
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
  other: 'ui.refused.other',
} as const satisfies Record<Refusal, string>;

/** For tests: forget everything. */
export function resetRefused(): void {
  owner = null;
  waiting = [];
  closedAt = null;
}
