import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { BACKOFF_JITTER, backoffDelay, VOICE_BACKOFF_MS } from './backoff';

describe('backoffDelay', () => {
  it('follows the voice schedule without jitter: 30 s, 1, 2, 5, then 10 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 50].map((n) => backoffDelay(n, 0))).toEqual([
      30_000, 60_000, 120_000, 300_000, 600_000, 600_000, 600_000,
    ]);
  });

  it('takes up to half of each wait off at random, never adding to it', () => {
    expect(backoffDelay(1, 0.5)).toBe(22_500);
    expect(backoffDelay(5, 0.999_999)).toBe(300_000);
    expect(backoffDelay(5, 1)).toBe(300_000);
  });

  it('counts no failures, a fraction or nonsense as a sensible step', () => {
    expect(backoffDelay(0, 0)).toBe(30_000);
    expect(backoffDelay(-3, 0)).toBe(30_000);
    expect(backoffDelay(2.7, 0)).toBe(60_000);
    expect(backoffDelay(Number.POSITIVE_INFINITY, 0)).toBe(600_000);
    expect(backoffDelay(Number.NaN, 0)).toBe(600_000);
    expect(backoffDelay(1, Number.NaN)).toBe(30_000);
    expect(backoffDelay(1, -1)).toBe(30_000);
    expect(backoffDelay(1, 0, [])).toBe(0);
    expect(backoffDelay(1, 1, [1000], 2)).toBe(0);
    expect(backoffDelay(1, 1, [1000], -1)).toBe(1000);
  });

  it('stays within (1 − jitter) of its step and the step itself', () => {
    fc.assert(
      fc.property(fc.integer({ min: -5, max: 1000 }), fc.double({ min: 0, max: 1, noNaN: true }), (n, r) => {
        const step = VOICE_BACKOFF_MS[Math.min(Math.max(n, 1), VOICE_BACKOFF_MS.length) - 1] ?? 0;
        const d = backoffDelay(n, r);
        expect(d).toBeLessThanOrEqual(step);
        expect(d).toBeGreaterThanOrEqual(Math.round(step * (1 - BACKOFF_JITTER)));
      }),
    );
  });

  it('never waits less after more failures, at the same draw', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50 }), fc.double({ min: 0, max: 1, noNaN: true }), (n, r) => {
        expect(backoffDelay(n + 1, r)).toBeGreaterThanOrEqual(backoffDelay(n, r));
      }),
    );
  });

  it('never waits more than the cap, however long the outage', () => {
    const cap = Math.max(...VOICE_BACKOFF_MS);
    fc.assert(
      fc.property(fc.nat(), fc.double({ min: 0, max: 1, noNaN: true }), (n, r) => {
        expect(backoffDelay(n, r)).toBeLessThanOrEqual(cap);
      }),
    );
  });
});
