import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  LEAD_IN_S,
  LEVEL_WINDOW_S,
  meterShare,
  rms,
  soundBounds,
  soundThreshold,
  TAIL_S,
  toDb,
} from './silence';

/** Levels for a recording: `quiet` windows of room hum, `loud` of speech, `after` of hum again. */
function take(quiet: number, loud: number, after: number, hum = 0.001, voice = 0.1): number[] {
  return [
    ...Array<number>(quiet).fill(hum),
    ...Array<number>(loud).fill(voice),
    ...Array<number>(after).fill(hum),
  ];
}
const length = (levels: number[]) => levels.length * LEVEL_WINDOW_S;

describe('silence', () => {
  it('measures RMS and dB', () => {
    expect(rms(new Float32Array([]))).toBe(0);
    expect(rms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
    expect(toDb(1)).toBeCloseTo(0);
    expect(toDb(0.1)).toBeCloseTo(-20);
    expect(toDb(0)).toBeCloseTo(-120);
  });

  it('fills the meter from -60 dB to full scale', () => {
    expect(meterShare(0)).toBe(0);
    expect(meterShare(0.001)).toBeCloseTo(0);
    expect(meterShare(0.0316)).toBeCloseTo(0.5, 1);
    expect(meterShare(1)).toBe(1);
    expect(meterShare(4)).toBe(1);
  });

  it('sets the threshold 12 dB over the room, between -55 and -30 dB', () => {
    expect(soundThreshold([])).toBe(-55);
    expect(soundThreshold(Array<number>(20).fill(-90))).toBe(-55);
    expect(soundThreshold(Array<number>(20).fill(-60))).toBe(-48);
    expect(soundThreshold(Array<number>(20).fill(-20))).toBe(-30);
  });

  it('keeps half a second before the first sound and a second after the last', () => {
    // 3 s of hum, 10 s of speech, 4 s of hum.
    const levels = take(60, 200, 80);
    const b = soundBounds(levels, length(levels));
    expect(b).toEqual({ kind: 'sound', start: 3 - LEAD_IN_S, end: 13 + TAIL_S, trims: true });
  });

  it('never cuts past either end', () => {
    const levels = take(2, 100, 3);
    const b = soundBounds(levels, length(levels));
    expect(b).toEqual({ kind: 'sound', start: 0, end: length(levels), trims: false });
  });

  it('leaves alone a take with too little quiet to be worth a cut', () => {
    // 0.6 s before (0.1 s after the lead-in) and 1.2 s after (0.2 s after the tail).
    const levels = take(12, 100, 24);
    const b = soundBounds(levels, length(levels));
    expect(b).toEqual({ kind: 'sound', start: 0, end: length(levels), trims: false });
  });

  it('ignores a click shorter than a fifth of a second', () => {
    // A key press 1 s in, 0.1 s long, then 2 s of hum before the voice.
    const levels = [...take(20, 2, 40, 0.001, 0.3), ...take(0, 100, 60)];
    const b = soundBounds(levels, length(levels));
    expect(b.kind).toBe('sound');
    if (b.kind === 'sound') expect(b.start).toBeCloseTo(62 * LEVEL_WINDOW_S - LEAD_IN_S);
  });

  it('calls a take with no sound silent', () => {
    expect(soundBounds(take(100, 0, 0), 5)).toEqual({ kind: 'silent' });
    expect(soundBounds([], 0)).toEqual({ kind: 'silent' });
    // A steady hum is the room, not a voice.
    expect(soundBounds(take(0, 100, 0, 0.02, 0.02), 5)).toEqual({ kind: 'silent' });
  });

  it('finds the voice in a noisy room', () => {
    const levels = take(40, 100, 40, 0.02, 0.2);
    const b = soundBounds(levels, length(levels));
    expect(b).toMatchObject({ kind: 'sound', trims: true });
    if (b.kind === 'sound') expect(b.start).toBeCloseTo(2 - LEAD_IN_S);
  });

  it('always gives bounds inside the take, around every sustained sound', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.constant(0.0005), fc.double({ min: 0, max: 1, noNaN: true })), {
          maxLength: 400,
        }),
        (levels) => {
          const seconds = length(levels);
          const b = soundBounds(levels, seconds);
          if (b.kind === 'silent') return;
          expect(b.start).toBeGreaterThanOrEqual(0);
          expect(b.end).toBeLessThanOrEqual(seconds + 1e-9);
          expect(b.start).toBeLessThan(b.end);
          if (!b.trims) expect([b.start, b.end]).toEqual([0, seconds]);
        },
      ),
    );
  });
});
