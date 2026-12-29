import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arcStroke, circumference, polar, practiceArcs, ringPoints, weekLayout } from './orbit';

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
          expect(lit / 360).toBeCloseTo(done.filter(Boolean).length / done.length, 6);
        },
      ),
    );
  });

  it('no practices means no arcs', () => {
    expect(practiceArcs(0)).toEqual([]);
    expect(() => practiceArcs(-1)).toThrow(RangeError);
  });
});

describe('ringPoints spacing', () => {
  it('neighbours are exactly one chord of 360/n apart (2r·sin(π/n))', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 24 }), radius, coord, (n, r, off) => {
        const pts = ringPoints(n, 0, 0, r, off);
        const chord = 2 * r * Math.sin(Math.PI / n);
        pts.forEach((p, i) => {
          expect(dist(p, pts[(i + 1) % n] ?? p)).toBeCloseTo(chord, 6);
        });
      }),
    );
  });
});

describe('weekLayout with halos', () => {
  it('neighbouring halos never touch and the extent contains the outermost halo', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 100, noNaN: true }),
        fc.double({ min: 0.5, max: 5, noNaN: true }),
        fc.double({ min: 0.5, max: 8, noNaN: true }),
        fc.double({ min: 0.01, max: 20, noNaN: true }),
        fc.integer({ min: 1, max: 7 }),
        (inner, pointR, haloR, extra, days) => {
          const reach = Math.max(pointR, haloR);
          const { radii, extent } = weekLayout(inner, 2 * reach + extra, pointR, haloR, days);
          expect(radii).toHaveLength(days);
          for (let i = 1; i < radii.length; i++)
            expect((radii[i] ?? 0) - reach - ((radii[i - 1] ?? 0) + reach)).toBeGreaterThan(0);
          expect(extent).toBeGreaterThanOrEqual((radii.at(-1) ?? 0) + haloR - 1e-9);
          expect(extent).toBeGreaterThanOrEqual((radii.at(-1) ?? 0) + pointR - 1e-9);
        },
      ),
    );
  });

  it('refuses halos that would collide and impossible day counts', () => {
    expect(() => weekLayout(10, 6, 2, 3)).toThrow(RangeError);
    expect(() => weekLayout(10, 6, 2, 2.9)).not.toThrow();
    for (const days of [0, 8, 2.5]) expect(() => weekLayout(10, 6, 2, 2, days)).toThrow(RangeError);
  });
});

describe('arcStroke (how an arc becomes SVG)', () => {
  const arcArb = fc.record({
    n: fc.integer({ min: 1, max: 24 }),
    off: fc.double({ min: -720, max: 720, noNaN: true }),
    r: fc.double({ min: 1, max: 100, noNaN: true }),
  });

  it('the rotation moves the stroke start (3 o’clock) onto the arc’s start', () => {
    fc.assert(
      fc.property(arcArb, ({ n, off, r }) => {
        for (const arc of practiceArcs(n, off)) {
          const { rotate } = arcStroke(r, arc, true);
          // SVG rotate() is clockwise on screen, the same direction as `polar` angles.
          const start = polar(0, 0, r, 90 + rotate);
          const want = polar(0, 0, r, arc.start);
          expect(start.x).toBeCloseTo(want.x, 6);
          expect(start.y).toBeCloseTo(want.y, 6);
        }
      }),
    );
    expect(arcStroke(10, { start: 0, sweep: 90 }, true).rotate).toBe(-90);
  });

  it('dash lengths are the arc’s share of the circle and add up to the whole ring', () => {
    fc.assert(
      fc.property(arcArb, ({ n, off, r }) => {
        const strokes = practiceArcs(n, off).map((a) => arcStroke(r, a, true));
        for (const s of strokes) {
          expect(s.dash).toBeCloseTo(circumference(r) / n, 6);
          expect(s.gap).toBeCloseTo(circumference(r), 6);
        }
        expect(strokes.reduce((t, s) => t + s.dash, 0)).toBeCloseTo(circumference(r), 6);
      }),
    );
  });

  it('a lit arc shows its whole dash; an unlit one hides exactly all of it', () => {
    fc.assert(
      fc.property(arcArb, ({ n, off, r }) => {
        for (const arc of practiceArcs(n, off)) {
          expect(arcStroke(r, arc, true).offset).toBe(0);
          const unlit = arcStroke(r, arc, false);
          expect(unlit.offset).toBe(unlit.dash);
        }
      }),
    );
  });

  it('a share of an arc always ends at its own practice’s point, for 2 to 7 practices', () => {
    const angle = (r: number, s: ReturnType<typeof arcStroke>) =>
      // The stroke starts at the arc's start (rotate + 90); the dash is lit from -offset for `dash`.
      90 + s.rotate + ((s.dash - s.offset) / circumference(r)) * 360;
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 7 }),
        fc.double({ min: -720, max: 720, noNaN: true }),
        fc.double({ min: 1, max: 100, noNaN: true }),
        fc.double({ min: 0.01, max: 1, noNaN: true }),
        (n, off, r, share) => {
          const points = ringPoints(n, 0, 0, r, off);
          practiceArcs(n, off).forEach((arc, i) => {
            const s = arcStroke(r, arc, share);
            const end = polar(0, 0, r, angle(r, s));
            expect(end.x).toBeCloseTo(points[i]?.x ?? Number.NaN, 6);
            expect(end.y).toBeCloseTo(points[i]?.y ?? Number.NaN, 6);
            // and it starts that share of the arc back from the point, never before the arc's start
            expect(-s.offset).toBeGreaterThanOrEqual(-1e-9);
            expect(s.dash).toBeCloseTo((circumference(r) / n) * share, 6);
          });
        },
      ),
    );
  });

  it('lit is a share of 1 and unlit of 0; out of range is clamped and NaN is unlit; the offset stays within the arc', () => {
    fc.assert(
      fc.property(
        arcArb,
        fc.oneof(fc.double(), fc.constantFrom(Number.NaN, Infinity, -Infinity, -1, 2)),
        ({ n, off, r }, lit) => {
          for (const arc of practiceArcs(n, off)) {
            const whole = circumference(r) / n;
            expect(arcStroke(r, arc, true)).toEqual(arcStroke(r, arc, 1));
            expect(arcStroke(r, arc, false)).toEqual(arcStroke(r, arc, 0));
            expect(arcStroke(r, arc, Number.NaN)).toEqual(arcStroke(r, arc, 0));
            const s = arcStroke(r, arc, lit);
            expect(s.offset).toBeGreaterThanOrEqual(-whole - 1e-9);
            expect(s.offset).toBeLessThanOrEqual(whole + 1e-9);
            expect(s.dash).toBeGreaterThanOrEqual(0);
            expect(s.dash).toBeLessThanOrEqual(whole + 1e-9);
            expect(s.gap).toBeCloseTo(circumference(r), 6);
          }
        },
      ),
    );
    expect(arcStroke(10, { start: 0, sweep: 90 }, 2)).toEqual(arcStroke(10, { start: 0, sweep: 90 }, true));
    expect(arcStroke(10, { start: 0, sweep: 90 }, -1)).toEqual(arcStroke(10, { start: 0, sweep: 90 }, false));
  });
});
