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

/** Circumference, for stroke-dasharray based fills. */
export function circumference(r: number): number {
  return 2 * Math.PI * r;
}

export interface WeekLayout {
  /** Radius per day, Monday (index 0) innermost. */
  radii: number[];
  /** Outer edge including the outermost point's halo: the viewBox half-size needed. */
  extent: number;
}

/**
 * `days` concentric rings (1–7) from `inner` outwards, `gap` apart. Points of radius `pointR` wear a
 * halo of `haloR` when lit; neighbouring rings' halos never touch.
 */
export function weekLayout(inner: number, gap: number, pointR: number, haloR = pointR, days = 7): WeekLayout {
  if (!Number.isInteger(days) || days < 1 || days > 7) throw new RangeError(`days must be 1–7: ${days}`);
  const reach = Math.max(pointR, haloR);
  if (inner <= 0 || gap <= 2 * reach) throw new RangeError('rings would overlap their points');
  const radii = Array.from({ length: days }, (_, i) => inner + i * gap);
  return { radii, extent: (radii.at(-1) ?? inner) + reach };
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

export interface ArcStroke {
  /** Degrees for SVG `rotate()` about the centre. An SVG circle's stroke starts at 3 o'clock. */
  rotate: number;
  /** Length of the visible dash; the gap is the whole circumference so it never repeats. */
  dash: number;
  gap: number;
  /**
   * Where the dash sits: 0 from the arc's start to its point; `dash` hides it before the start;
   * negative moves it on, so a share of the arc ends at the practice's point (the fill animates
   * between them).
   */
  offset: number;
}

/**
 * How to draw `arc` on a circle of radius `r` with stroke-dasharray: lit, unlit, or the share of it
 * lit (0–1; a partly done practice is 0.5). A share is the part of the arc that ends at its own
 * point, never the part touching the practice before it. Anything not a number from 0 to 1 is
 * clamped, and NaN is unlit.
 */
export function arcStroke(r: number, arc: Arc, lit: boolean | number): ArcStroke {
  const whole = (circumference(r) * arc.sweep) / 360;
  const share =
    typeof lit === 'boolean' ? Number(lit) : Number.isNaN(lit) ? 0 : Math.min(1, Math.max(0, lit));
  const gap = circumference(r);
  // Unlit, the whole dash waits just before the start, so lighting sweeps it in up to the point.
  if (share === 0) return { rotate: arc.start - 90, dash: whole, gap, offset: whole };
  return { rotate: arc.start - 90, dash: whole * share, gap, offset: -whole * (1 - share) || 0 };
}
