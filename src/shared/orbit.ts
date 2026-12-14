/**
 * Orbit geometry (the signature motif, docs/design-direction.md): a day is a ring, each practice a
 * point on it; a week is seven concentric rings, Monday innermost. Pure maths in SVG user units.
 */

export interface Point {
  x: number;
  y: number;
}

/** Angle 0 is 12 o'clock; angles grow clockwise (SVG y points down). */
export function polar(cx: number, cy: number, r: number, degrees: number): Point {
  const rad = ((degrees - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

/**
 * Evenly spaced practice points on a ring, starting at 12 o'clock. A single point sits at the top;
 * `offset` (degrees) rotates the set so stacked week rings don't line their points up.
 */
export function ringPoints(count: number, cx: number, cy: number, r: number, offset = 0): Point[] {
  if (!Number.isInteger(count) || count < 0) throw new RangeError(`count must be a whole number: ${count}`);
  return Array.from({ length: count }, (_, i) => polar(cx, cy, r, offset + (360 * i) / count));
}

/** Fraction of a ring that is complete, clamped to [0, 1]; an empty day counts as complete. */
export function fractionDone(done: number, total: number): number {
  if (total <= 0) return 1;
  return Math.min(1, Math.max(0, done / total));
}

/** Circumference, for stroke-dasharray based fills. */
export function circumference(r: number): number {
  return 2 * Math.PI * r;
}

/** Stroke-dashoffset that reveals `fraction` of a ring drawn from 12 o'clock clockwise. */
export function dashOffset(r: number, fraction: number): number {
  return circumference(r) * (1 - Math.min(1, Math.max(0, fraction)));
}

export interface WeekLayout {
  /** Radius per day, Monday (index 0) innermost. */
  radii: number[];
  /** Outer edge including the point radius: the viewBox half-size needed. */
  extent: number;
}

/** Seven concentric rings from `inner` outwards, `gap` apart, with room for points of `pointR`. */
export function weekLayout(inner: number, gap: number, pointR: number, days = 7): WeekLayout {
  if (inner <= 0 || gap <= 2 * pointR) throw new RangeError('rings would overlap their points');
  const radii = Array.from({ length: days }, (_, i) => inner + i * gap);
  return { radii, extent: (radii.at(-1) ?? inner) + pointR };
}

export interface Arc {
  /** Degrees clockwise from 12 o'clock where the arc starts. */
  start: number;
  sweep: number;
}

/**
 * One arc per practice, ending at that practice's point: practice i owns the 1/n of the ring that
 * leads up to it. Lighting a practice fills its own arc, so the fill always matches the lit points,
 * whatever order practices are done in (a single arc from 12 o'clock would not).
 */
export function practiceArcs(count: number, offset = 0): Arc[] {
  if (!Number.isInteger(count) || count < 0) throw new RangeError(`count must be a whole number: ${count}`);
  const sweep = count === 0 ? 0 : 360 / count;
  return Array.from({ length: count }, (_, i) => ({ start: offset + sweep * (i - 1), sweep }));
}
