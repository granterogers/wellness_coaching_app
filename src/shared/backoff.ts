/**
 * Retry pacing for work that waits on the server (voice notes now). Pure, so the schedule is
 * tested on its own and the adapters only keep a timer.
 *
 * The wait grows with each failed try in a row along a fixed schedule and then stays at its last
 * step. Each wait is shortened by up to `jitter` of itself, picked at random, so devices that
 * failed together during an outage don't all come back at the same moment. Never longer than the
 * step, so the first retry is never later than the first step.
 */

/** Voice notes: 30 s, then 1, 2 and 5 minutes, then every 10 minutes at most. */
export const VOICE_BACKOFF_MS: readonly number[] = [30_000, 60_000, 120_000, 300_000, 600_000];
/** The share of a wait that jitter may take off it. */
export const BACKOFF_JITTER = 0.5;

/**
 * How long to wait after `failures` failed tries in a row (1 for the first), given `random` in
 * [0, 1) (Math.random in the app). Fewer than one failure counts as one.
 */
export function backoffDelay(
  failures: number,
  random: number,
  schedule: readonly number[] = VOICE_BACKOFF_MS,
  jitter: number = BACKOFF_JITTER,
): number {
  if (schedule.length === 0) return 0;
  const step = Number.isFinite(failures) ? Math.max(1, Math.floor(failures)) : schedule.length;
  const nominal = schedule[Math.min(step, schedule.length) - 1] ?? 0;
  const r = Number.isFinite(random) ? Math.min(Math.max(random, 0), 1) : 0;
  const j = Math.min(Math.max(jitter, 0), 1);
  return Math.round(nominal * (1 - j * r));
}
