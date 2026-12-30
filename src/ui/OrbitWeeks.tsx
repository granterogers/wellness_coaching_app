import type { CSSProperties } from 'react';
import { arcStroke, practiceArcs, ringPoints } from '@/shared/orbit';
import type { DayMark } from '@/shared/progressView';

/**
 * Weeks in the orbit's language (docs/design-direction.md), for the client's Progress tab: each week
 * is a small ring and each of its days a point on it, Monday at 12 o'clock and clockwise. A day
 * practised lights its point and fills its slice of the ring (half for a day partly done), exactly
 * as a practice does on Today's ring; a day with something asked and none of it done stays an unlit
 * point, never a mark of its own; a rest day is a dashed point; a day with nothing asked is a faint
 * dot; days ahead, or before coaching began, have nothing. The current week has the stronger track.
 */
export interface OrbitWeekData {
  key: string;
  days: readonly DayMark[];
  current: boolean;
  /** The week's accessible name, in the user's language. */
  label: string;
  /** A short visible caption under the ring (the week's Monday). */
  caption: string;
}

const VIEW = 100;
const C = VIEW / 2;
/** Ring radius, point and halo in viewBox units: everything stays inside the viewBox. */
export const WEEKS_GEOMETRY = { r: 36, pointR: 6.5, haloR: 9.5, dotR: 2.5 } as const;

const lit = (mark: DayMark | undefined) => (mark === 'done' ? 1 : mark === 'partial' ? 0.5 : 0);

export function WeekRing({ days, current }: { days: readonly DayMark[]; current: boolean }) {
  const { r, pointR, haloR, dotR } = WEEKS_GEOMETRY;
  const points = ringPoints(7, C, C, r);
  return (
    <svg
      className="orbit orbit-weekring"
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      aria-hidden="true"
      focusable="false"
      data-current={current || undefined}
    >
      <circle className="orbit-track" cx={C} cy={C} r={r} />
      {practiceArcs(7).map((arc, k) => {
        const share = lit(days[k]);
        if (share === 0) return null;
        const stroke = arcStroke(r, arc, share);
        return (
          <circle
            key={k}
            className="orbit-fill"
            cx={C}
            cy={C}
            r={r}
            transform={`rotate(${stroke.rotate} ${C} ${C})`}
            strokeDasharray={`${stroke.dash} ${stroke.gap}`}
            strokeDashoffset={stroke.offset}
            data-testid="weekring-fill"
          />
        );
      })}
      {points.map((pt, i) => {
        const mark = days[i];
        const style = { '--at': i / 7 } as CSSProperties;
        if (mark === 'free')
          return (
            <circle key={i} className="orbit-weekring-free" cx={pt.x} cy={pt.y} r={dotR} style={style} />
          );
        if (mark === 'rest')
          return (
            <circle
              key={i}
              className="orbit-weekring-rest"
              cx={pt.x}
              cy={pt.y}
              r={pointR}
              // Three dashes round the point, whatever its size: coarse enough to read as rest,
              // never as a point struck through.
              pathLength={3}
              style={style}
              data-testid="weekring-rest"
            />
          );
        if (mark !== 'open' && mark !== 'done' && mark !== 'partial') return null;
        const done = mark === 'done' ? 'true' : mark === 'partial' ? 'partial' : 'false';
        return (
          <g key={i} className="orbit-dot" style={style}>
            <circle className="orbit-halo" cx={pt.x} cy={pt.y} r={haloR} data-done={done} />
            <circle
              className="orbit-point"
              cx={pt.x}
              cy={pt.y}
              r={pointR}
              data-done={done}
              data-testid="weekring-point"
            />
            {mark === 'partial' && (
              <path
                className="orbit-half"
                d={`M ${pt.x - pointR} ${pt.y} A ${pointR} ${pointR} 0 0 0 ${pt.x + pointR} ${pt.y} Z`}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** The weeks as a list, oldest first: one ring each, its caption beneath, its name for screen readers. */
export function OrbitWeeks({ weeks, label }: { weeks: readonly OrbitWeekData[]; label: string }) {
  return (
    <ol className="orbit-weeks" aria-label={label}>
      {weeks.map((w) => (
        <li key={w.key} className="orbit-weeks-item" data-current={w.current || undefined}>
          <WeekRing days={w.days} current={w.current} />
          <span className="orbit-weeks-caption" aria-hidden="true">
            {w.caption}
          </span>
          <span className="sr-only">{w.label}</span>
        </li>
      ))}
    </ol>
  );
}
