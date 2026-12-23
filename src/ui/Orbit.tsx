import type { CSSProperties } from 'react';
import { arcStroke, practiceArcs, ringPoints, weekLayout } from '@/shared/orbit';

/**
 * The orbit (docs/design-direction.md): replaces every progress bar. A day is a ring; each practice
 * is a point that lights when completed, and the ring fills as practices are done. Rest days are a
 * dashed ring. A week is seven concentric rings, Monday innermost. The caller supplies the
 * accessible label in the user's language (e.g. "2 of 3 practices done today").
 */

export interface OrbitPractice {
  id: string;
  done: boolean;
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
      <circle className="orbit-track" cx={C} cy={C} r={r} />
      {practiceArcs(total, offset).map((arc, k) => {
        const practice = day.practices[k];
        const stroke = arcStroke(r, arc, practice?.done ?? false);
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
            data-done={practice?.done ?? false}
            data-testid="orbit-fill"
          />
        );
      })}
      {points.map((pt, i) => {
        const practice = day.practices[i];
        if (!practice) return null;
        return (
          <g key={practice.id}>
            <circle className="orbit-halo" cx={pt.x} cy={pt.y} r={haloR} data-done={practice.done} />
            {/* The warm ring a point sends out as it lights (app.css; Today only). */}
            <circle className="orbit-ripple" cx={pt.x} cy={pt.y} r={haloR} data-done={practice.done} />
            <circle
              className="orbit-point"
              cx={pt.x}
              cy={pt.y}
              r={pointR}
              data-done={practice.done}
              data-testid="orbit-point"
            />
          </g>
        );
      })}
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
