import type { CSSProperties } from 'react';
import { arcStroke, practiceArcs, ringPoints, weekLayout } from '@/shared/orbit';
import { useJustLit } from './useJustLit';

/**
 * The orbit (docs/design-direction.md): replaces every progress bar. A day is a ring; each practice
 * is a point that lights when completed, and the ring fills as practices are done. A practice partly
 * done lights half: a half-filled point and half its arc, so the shape carries the state, not a new
 * colour. Rest days are a dashed ring. A week is seven concentric rings, Monday innermost. The caller
 * supplies the accessible label in the user's language (e.g. "2 of 3 practices done today, 1 partly").
 */

export interface OrbitPractice {
  id: string;
  /** Ticked: done, or partly done. */
  done: boolean;
  /** Only partly done: drawn half lit. */
  partial?: boolean;
}

/** How lit a practice is: all, half (partly done) or not at all. */
function litOf(practice: OrbitPractice | undefined): 'true' | 'partial' | 'false' {
  if (!practice?.done) return 'false';
  return practice.partial ? 'partial' : 'true';
}

export interface OrbitDayData {
  practices: OrbitPractice[];
  rest?: boolean;
}

const VIEW = 100;
const C = VIEW / 2;

/** Ring radius, point and halo per size, in viewBox units. Everything stays inside the viewBox. */
export const GEOMETRY = {
  day: { r: 40, pointR: 4.5, haloR: 8 },
  mini: { r: 36, pointR: 7, haloR: 12 },
  week: { inner: 11, gap: 6, pointR: 1.8, haloR: 2.95 },
} as const;

function Ring({
  r,
  day,
  today = false,
  offset = 0,
  pointR,
  haloR,
}: {
  r: number;
  day: OrbitDayData;
  today?: boolean;
  offset?: number;
  pointR: number;
  haloR: number;
}) {
  if (day.rest) {
    return <circle className="orbit-rest" cx={C} cy={C} r={r} data-testid="orbit-rest" />;
  }
  const total = day.practices.length;
  const points = ringPoints(total, C, C, r, offset);
  return (
    <g className={today ? 'orbit-today' : undefined}>
      {/* pathLength lets Today's ring draw itself in (app.css, track-draw). */}
      <circle className="orbit-track" cx={C} cy={C} r={r} pathLength={100} />
      {/* Each arc ends at its practice's point, so it is whole once the drawing reaches that point
          (the first practice's arc leads up to 12 o'clock: the end of the turn). */}
      {practiceArcs(total, offset).map((arc, k) => {
        const practice = day.practices[k];
        const lit = litOf(practice);
        const stroke = arcStroke(r, arc, lit === 'true' ? 1 : lit === 'partial' ? 0.5 : 0);
        return (
          <circle
            key={practice?.id ?? k}
            className="orbit-fill"
            cx={C}
            cy={C}
            r={r}
            transform={`rotate(${stroke.rotate} ${C} ${C})`}
            strokeDasharray={`${stroke.dash} ${stroke.gap}`}
            strokeDashoffset={stroke.offset}
            data-done={lit}
            data-testid="orbit-fill"
            style={{ '--at': k === 0 ? 1 : k / total } as CSSProperties}
          />
        );
      })}
      {points.map((pt, i) => {
        const practice = day.practices[i];
        if (!practice) return null;
        return (
          <OrbitPoint
            key={practice.id}
            x={pt.x}
            y={pt.y}
            pointR={pointR}
            haloR={haloR}
            done={practice.done}
            partial={practice.done && practice.partial === true}
            at={i / total}
          />
        );
      })}
    </g>
  );
}

/**
 * A practice's point, its halo and the ripple it sends out. `at` (0–1) is how far round the ring it
 * sits, clockwise from 12 o'clock, so Today's ring can light it as the drawing passes. A fresh tick
 * marks it `data-just-lit` for its bloom and ripple (and so does a partly done one raised to done); a
 * point already done when it mounts only fades in. Partly done, the lower half of the point fills.
 */
function OrbitPoint({
  x,
  y,
  pointR,
  haloR,
  done,
  partial,
  at,
}: {
  x: number;
  y: number;
  pointR: number;
  haloR: number;
  done: boolean;
  partial: boolean;
  at: number;
}) {
  const ticked = useJustLit(done);
  const raised = useJustLit(done && !partial);
  const justLit = ticked || raised || undefined;
  const lit = partial ? 'partial' : done;
  const style = { '--at': at } as CSSProperties;
  return (
    <g className="orbit-dot" style={style}>
      <circle className="orbit-halo" cx={x} cy={y} r={haloR} data-done={lit} data-just-lit={justLit} />
      {/* The warm ring a point sends out as it lights (app.css; Today only). */}
      <circle className="orbit-ripple" cx={x} cy={y} r={haloR} data-done={lit} data-just-lit={justLit} />
      <circle
        className="orbit-point"
        cx={x}
        cy={y}
        r={pointR}
        data-done={lit}
        data-just-lit={justLit}
        data-testid="orbit-point"
      />
      {partial && (
        // The lower half of the point, filled: half lit, inside its outline.
        <path
          className="orbit-half"
          d={`M ${x - pointR} ${y} A ${pointR} ${pointR} 0 0 0 ${x + pointR} ${y} Z`}
          data-just-lit={justLit}
          data-testid="orbit-half"
        />
      )}
    </g>
  );
}

/**
 * `glow` (0–1), when given, is the client's level, shown as a warm wash inside the ring that grows
 * brighter, never as a bar (DECISIONS 2026-12-17). It shows at rest too, whatever is done.
 */
export function OrbitDay({
  day,
  label,
  size = 'day',
  glow,
}: {
  day: OrbitDayData;
  label: string;
  size?: 'day' | 'mini';
  glow?: number;
}) {
  const geometry = GEOMETRY[size];
  return (
    <svg
      className={`orbit orbit-${size}`}
      style={
        glow === undefined ? undefined : ({ '--orbit-glow': Math.min(1, Math.max(0, glow)) } as CSSProperties)
      }
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      data-rest={day.rest || undefined}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {/* Out to the ring's centre line, so the ring is its edge. */}
      {glow !== undefined && (
        <circle className="orbit-wash" cx={C} cy={C} r={geometry.r} data-testid="orbit-wash" />
      )}
      <Ring day={day} today {...geometry} />
    </svg>
  );
}

/**
 * `days` is Monday-first; `todayIndex` (0–6) marks today's ring, or -1 for a past week. An empty
 * week (still loading, or nothing planned) draws an empty orbit rather than failing; more than seven
 * days is a programme bug and still throws.
 */
export function OrbitWeek({
  days,
  todayIndex,
  label,
}: {
  days: OrbitDayData[];
  todayIndex: number;
  label: string;
}) {
  const { inner, gap, pointR, haloR } = GEOMETRY.week;
  const radii = days.length === 0 ? [] : weekLayout(inner, gap, pointR, haloR, days.length).radii;
  return (
    <svg className="orbit orbit-week" viewBox={`0 0 ${VIEW} ${VIEW}`} role="img" aria-label={label}>
      {days.map((day, i) => (
        <Ring
          key={i}
          r={radii[i] ?? 0}
          day={day}
          today={i === todayIndex}
          offset={i * 23}
          pointR={pointR}
          haloR={haloR}
        />
      ))}
    </svg>
  );
}
