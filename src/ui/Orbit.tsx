import { circumference, practiceArcs, ringPoints, weekLayout } from '@/shared/orbit';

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
const POINT_R = 4.5;
const HALO_R = 8;

function Ring({
  r,
  day,
  today = false,
  offset = 0,
  pointR = POINT_R,
}: {
  r: number;
  day: OrbitDayData;
  today?: boolean;
  offset?: number;
  pointR?: number;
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
        const len = (circumference(r) * arc.sweep) / 360;
        return (
          <circle
            key={practice?.id ?? k}
            className="orbit-fill"
            cx={C}
            cy={C}
            r={r}
            transform={`rotate(${arc.start - 90} ${C} ${C})`}
            strokeDasharray={`${len} ${circumference(r)}`}
            strokeDashoffset={practice?.done ? 0 : len}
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
            <circle
              className="orbit-halo"
              cx={pt.x}
              cy={pt.y}
              r={HALO_R * (pointR / POINT_R)}
              data-done={practice.done}
            />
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

export function OrbitDay({
  day,
  label,
  size = 'day',
}: {
  day: OrbitDayData;
  label: string;
  size?: 'day' | 'mini';
}) {
  return (
    <svg
      className={`orbit orbit-${size}`}
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <Ring r={size === 'mini' ? 38 : 40} day={day} today pointR={size === 'mini' ? 7 : POINT_R} />
    </svg>
  );
}

/** `days` is Monday-first; `todayIndex` (0–6) marks today's ring, or -1 for a past week. */
export function OrbitWeek({
  days,
  todayIndex,
  label,
}: {
  days: OrbitDayData[];
  todayIndex: number;
  label: string;
}) {
  const point = 2.6;
  const { radii } = weekLayout(14, 6, point, days.length);
  return (
    <svg className="orbit orbit-week" viewBox={`0 0 ${VIEW} ${VIEW}`} role="img" aria-label={label}>
      {days.map((day, i) => (
        <Ring key={i} r={radii[i] ?? 0} day={day} today={i === todayIndex} offset={i * 23} pointR={point} />
      ))}
    </svg>
  );
}
