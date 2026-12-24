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
