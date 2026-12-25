/**
 * Whether a client's coaching is open, from the statuses of their links to a coach (a client may
 * have had more than one coach). Any open link (invited, active or paused) keeps the app open;
 * otherwise an ended link means coaching has ended, and a withdrawn invite alone means it never
 * opened. With no link the app can't tell (a coach deleted the link, or the read failed): it stays
 * as it is, as the database already refuses anything new.
 */
export type CoachingState = 'open' | 'ended' | 'withdrawn' | 'unknown';

const OPEN = new Set(['invited', 'active', 'paused']);

export function coachingState(statuses: readonly string[]): CoachingState {
  if (statuses.some((s) => OPEN.has(s))) return 'open';
  if (statuses.includes('ended')) return 'ended';
  if (statuses.includes('withdrawn')) return 'withdrawn';
  return 'unknown';
}

/** Whether the client app gives way to the farewell screen. */
export const coachingClosed = (state: CoachingState | 'loading'): boolean =>
  state === 'ended' || state === 'withdrawn';

/** Where the client app's read of coaching stands, as the query reports it. */
export interface CoachingQuery {
  data: CoachingState | undefined;
  /** No answer yet (nothing saved or fetched). */
  pending: boolean;
  /** A request is out now. */
  fetching: boolean;
  /** Tries that failed so far. */
  failures: number;
  /** The saved cache is still being read back from the device. */
  restoring: boolean;
}

/**
 * What the app does with it: an answer (saved or fetched) is the state; while the saved cache is read
 * back, or the first try is out, it waits ('loading', which the app bounds to 2 seconds); offline or
 * after a failed try, it can't tell ('unknown'), so nothing is held back.
 */
export function coachingRead(q: CoachingQuery): CoachingState | 'loading' {
  if (q.data !== undefined) return q.data;
  if (q.restoring) return 'loading';
  return q.pending && q.fetching && q.failures === 0 ? 'loading' : 'unknown';
}
