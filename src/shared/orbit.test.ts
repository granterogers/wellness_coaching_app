import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  circumference,
  dashOffset,
  fractionDone,
  polar,
  practiceArcs,
  ringPoints,
  weekLayout,
} from './orbit';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const coord = fc.double({ min: -1000, max: 1000, noNaN: true });
const radius = fc.double({ min: 1, max: 1000, noNaN: true });

describe('polar', () => {
  it('puts 0° at 12 o’clock and 90° at 3 o’clock', () => {
    expect(polar(50, 50, 10, 0).x).toBeCloseTo(50);
    expect(polar(50, 50, 10, 0).y).toBeCloseTo(40);
    expect(polar(50, 50, 10, 90).x).toBeCloseTo(60);
    expect(polar(50, 50, 10, 90).y).toBeCloseTo(50);
  });
});

describe('ringPoints', () => {
  it('every point lies on the ring', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 24 }), coord, coord, radius, coord, (n, cx, cy, r, off) => {
        const pts = ringPoints(n, cx, cy, r, off);
        expect(pts).toHaveLength(n);
        for (const p of pts) expect(dist(p, { x: cx, y: cy })).toBeCloseTo(r, 6);
      }),
    );
  });

  it('points are evenly spaced (equal neighbour distances)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 24 }), radius, (n, r) => {
        const pts = ringPoints(n, 0, 0, r);
        const gaps = pts.map((p, i) => dist(p, pts[(i + 1) % n] ?? p));
        for (const g of gaps) expect(g).toBeCloseTo(gaps[0] ?? 0, 6);
      }),
    );
  });

  it('starts at 12 o’clock without an offset', () => {
    const [first] = ringPoints(3, 0, 0, 10);
    expect(first?.x).toBeCloseTo(0);
    expect(first?.y).toBeCloseTo(-10);
  });

  it('rejects impossible counts', () => {
    expect(() => ringPoints(-1, 0, 0, 1)).toThrow(RangeError);
    expect(() => ringPoints(1.5, 0, 0, 1)).toThrow(RangeError);
  });
});

describe('fractionDone and dashOffset', () => {
  it('fraction is always within [0, 1]', () => {
    fc.assert(
      fc.property(fc.integer({ min: -5, max: 50 }), fc.integer({ min: -5, max: 50 }), (d, t) => {
        const f = fractionDone(d, t);
        expect(f).toBeGreaterThanOrEqual(0);
        expect(f).toBeLessThanOrEqual(1);
      }),
    );
  });

  it('an empty day is complete; none done is empty; all done is full', () => {
    expect(fractionDone(0, 0)).toBe(1);
    expect(fractionDone(0, 3)).toBe(0);
    expect(fractionDone(3, 3)).toBe(1);
    expect(fractionDone(1, 4)).toBe(0.25);
  });

  it('dash offset runs from the full circumference (empty) to 0 (full), monotonically', () => {
    fc.assert(
      fc.property(
        radius,
        fc.double({ min: -1, max: 2, noNaN: true }),
        fc.double({ min: -1, max: 2, noNaN: true }),
        (r, a, b) => {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          expect(dashOffset(r, lo)).toBeGreaterThanOrEqual(dashOffset(r, hi) - 1e-9);
          expect(dashOffset(r, 0)).toBeCloseTo(circumference(r));
          expect(dashOffset(r, 1)).toBeCloseTo(0);
        },
      ),
    );
  });
});

describe('weekLayout', () => {
  it('rings never overlap their points and the extent contains them all', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 100, noNaN: true }),
        fc.double({ min: 0.5, max: 5, noNaN: true }),
        fc.double({ min: 0.01, max: 20, noNaN: true }),
        (inner, pointR, extra) => {
          const gap = 2 * pointR + extra;
          const { radii, extent } = weekLayout(inner, gap, pointR);
          expect(radii).toHaveLength(7);
          for (let i = 1; i < radii.length; i++)
            expect((radii[i] ?? 0) - (radii[i - 1] ?? 0)).toBeGreaterThan(2 * pointR);
          expect(extent).toBeGreaterThanOrEqual((radii.at(-1) ?? 0) + pointR - 1e-9);
        },
      ),
    );
  });

  it('refuses layouts whose points would collide', () => {
    expect(() => weekLayout(10, 4, 2)).toThrow(RangeError);
    expect(() => weekLayout(0, 10, 2)).toThrow(RangeError);
  });
});

describe('practiceArcs', () => {
  const norm = (deg: number) => ((deg % 360) + 360) % 360;

  it('each arc ends exactly at its own practice point', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 24 }),
        fc.double({ min: -720, max: 720, noNaN: true }),
        (n, off) => {
          const arcs = practiceArcs(n, off);
          arcs.forEach((a, i) => {
            const end = polar(0, 0, 10, a.start + a.sweep);
            const point = ringPoints(n, 0, 0, 10, off)[i];
            expect(end.x).toBeCloseTo(point?.x ?? NaN, 6);
            expect(end.y).toBeCloseTo(point?.y ?? NaN, 6);
          });
        },
      ),
    );
  });

  it('arcs tile the ring without overlap, so the lit total is done/total of the circle', () => {
    fc.assert(
      fc.property(
        fc.array(fc.boolean(), { minLength: 1, maxLength: 24 }),
        fc.integer({ min: 0, max: 359 }),
        (done, off) => {
          const arcs = practiceArcs(done.length, off);
          const total = arcs.reduce((s, a) => s + a.sweep, 0);
          expect(total).toBeCloseTo(360, 6);
          for (let i = 1; i < arcs.length; i++)
            expect(norm((arcs[i]?.start ?? 0) - (arcs[i - 1]?.start ?? 0))).toBeCloseTo(
              norm(arcs[0]?.sweep ?? 0),
              6,
            );
          const lit = arcs.filter((_, i) => done[i]).reduce((s, a) => s + a.sweep, 0);
          expect(lit / 360).toBeCloseTo(fractionDone(done.filter(Boolean).length, done.length), 6);
        },
      ),
    );
  });

  it('no practices means no arcs', () => {
    expect(practiceArcs(0)).toEqual([]);
    expect(() => practiceArcs(-1)).toThrow(RangeError);
  });
});
