/**
 * The quiet at the start and end of a recording the coach made in the browser (DECISIONS
 * 2026-12-30), found from the sound's level in short windows as it was recorded. Pure, so it is
 * tested on its own; the recorder measures, and Mediabunny cuts.
 */

/** Each level covers this much of the recording. */
export const LEVEL_WINDOW_S = 0.05;
/** Kept before the first sound and after the last, so a breath in or a last word isn't clipped. */
export const LEAD_IN_S = 0.5;
export const TAIL_S = 1;
/** Sound has to last this long to count, so the click of a key or the mouse doesn't. */
const SUSTAIN_S = 0.2;
/** Less than this at either end isn't worth cutting. */
const WORTH_CUTTING_S = 0.3;
/** The quietest the threshold goes, and the loudest, in dB below full scale. */
const QUIETEST_DB = -55;
const LOUDEST_DB = -30;
/** Speech sits this far above the room's own hum. */
const ABOVE_FLOOR_DB = 12;

/** A window's level in dB below full scale (its RMS), never below -120. */
export function toDb(rms: number): number {
  return 20 * Math.log10(Math.max(rms, 1e-6));
}

/** The root mean square of some samples. */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}

/**
 * The level above which a window counts as sound: 12 dB over the room's hum (the 10th percentile
 * of the windows), between -55 and -30 dB. A quiet room takes the quietest; a noisy one asks more.
 */
export function soundThreshold(levelsDb: readonly number[]): number {
  if (levelsDb.length === 0) return QUIETEST_DB;
  const sorted = [...levelsDb].sort((a, b) => a - b);
  const floor = sorted[Math.floor((sorted.length - 1) * 0.1)] ?? QUIETEST_DB;
  return Math.min(LOUDEST_DB, Math.max(QUIETEST_DB, floor + ABOVE_FLOOR_DB));
}

export type Bounds =
  /** Where the sound starts and ends, with a little kept either side; `trims` when worth a cut. */
  | { kind: 'sound'; start: number; end: number; trims: boolean }
  /** No sound anywhere: nothing reached the microphone, or it was muted. */
  | { kind: 'silent' };

/**
 * The part of a recording worth keeping, from its levels (RMS, one per `LEVEL_WINDOW_S`) and its
 * length in seconds.
 */
export function soundBounds(levels: readonly number[], seconds: number, windowS = LEVEL_WINDOW_S): Bounds {
  const db = levels.map(toDb);
  const threshold = soundThreshold(db);
  const sustain = Math.max(1, Math.round(SUSTAIN_S / windowS));
  // The first and last window of a run of `sustain` windows at or over the threshold.
  let first = -1;
  let last = -1;
  let run = 0;
  for (let i = 0; i < db.length; i++) {
    run = (db[i] ?? -120) >= threshold ? run + 1 : 0;
    if (run >= sustain) {
      if (first < 0) first = i - sustain + 1;
      last = i;
    }
  }
  if (first < 0) return { kind: 'silent' };
  const start = Math.max(0, first * windowS - LEAD_IN_S);
  const end = Math.min(seconds, (last + 1) * windowS + TAIL_S);
  const trims = start >= WORTH_CUTTING_S || seconds - end >= WORTH_CUTTING_S;
  return trims ? { kind: 'sound', start, end, trims } : { kind: 'sound', start: 0, end: seconds, trims };
}

/** A level from 0 to 1 for the meter: -60 dB and below is empty, 0 dB full. */
export function meterShare(rmsLevel: number): number {
  return Math.min(1, Math.max(0, (toDb(rmsLevel) + 60) / 60));
}
