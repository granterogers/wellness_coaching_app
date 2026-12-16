import { SPARK_DAYS, type SparkDay } from '@/shared/roster';

// Two small single-series charts per roster row (brief §10). One series each, so no legend: the
// column header names it and the accessible name states the plain fact. Each day keeps a hover
// title with its own figures. Geometry is in viewBox units, always 14 days wide with the latest day
// on the right, so rows line up even when fewer days come back; strokes and size come from tokens
// (app.css .spark).

const SLOT = 8; // one day's width in viewBox units
const H = 24;
const W = SPARK_DAYS * SLOT;
const R = 2.75; // a day's point, as on the orbit
const DOT = 0.75; // a day with nothing due

const firstX = (count: number) => (SPARK_DAYS - Math.min(count, SPARK_DAYS)) * SLOT;

interface SparkProps {
  days: readonly SparkDay[];
  label: string;
  dayTitle: (d: SparkDay) => string;
}

/**
 * Practices done per day, in the orbit's language (docs/design-direction.md): a filled point when
 * everything due was done, a hollow ring with an arc for the share done, a hollow ring when none was,
 * a dashed ring for a rest day, and a faint dot when nothing was due.
 */
export function CompletionSpark({ days, label, dayTitle }: SparkProps) {
  const shown = days.slice(-SPARK_DAYS);
  const x0 = firstX(shown.length);
  const cy = H / 2;
  return (
    <svg className="spark" viewBox={`0 0 ${String(W)} ${String(H)}`} role="img" aria-label={label}>
      {shown.map((d, i) => {
        const cx = x0 + i * SLOT + SLOT / 2;
        let mark;
        if (d.rest) mark = <circle className="spark-rest" cx={cx} cy={cy} r={R} />;
        else if (d.due === 0) mark = <circle className="spark-free" cx={cx} cy={cy} r={DOT} />;
        else if (d.done >= d.due) mark = <circle className="spark-done" cx={cx} cy={cy} r={R} />;
        else
          mark = (
            <>
              <circle className="spark-ring" cx={cx} cy={cy} r={R} />
              {d.done > 0 && (
                <circle
                  className="spark-arc"
                  cx={cx}
                  cy={cy}
                  r={R}
                  pathLength={1}
                  strokeDasharray={`${String(d.done / d.due)} 1`}
                  transform={`rotate(-90 ${String(cx)} ${String(cy)})`}
                />
              )}
            </>
          );
        return (
          <g key={d.day}>
            {mark}
            <rect className="spark-hit" x={cx - SLOT / 2} y={0} width={SLOT} height={H}>
              <title>{dayTitle(d)}</title>
            </rect>
          </g>
        );
      })}
    </svg>
  );
}

/** Average feeling per day (1–5) as a line, broken where no feeling was given. */
export function MoodSpark({ days, label, dayTitle }: SparkProps) {
  const shown = days.slice(-SPARK_DAYS);
  const x0 = firstX(shown.length);
  const y = (mood: number) => H - 2 - ((mood - 1) / 4) * (H - 4);
  const runs: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  shown.forEach((d, i) => {
    if (d.mood === null) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push({ x: x0 + i * SLOT + SLOT / 2, y: y(d.mood) });
  });
  if (run.length) runs.push(run);
  const lastWithMood = shown.findLastIndex((d) => d.mood !== null);
  return (
    <svg className="spark" viewBox={`0 0 ${String(W)} ${String(H)}`} role="img" aria-label={label}>
      <line className="spark-mid" x1={0} x2={W} y1={y(3)} y2={y(3)} />
      {runs.map((r) =>
        r.length === 1 ? null : (
          <polyline
            key={String(r[0]?.x)}
            className="spark-line"
            points={r.map((p) => `${String(p.x)},${String(p.y)}`).join(' ')}
          />
        ),
      )}
      {shown.map((d, i) => {
        if (d.mood === null) return null;
        // A point shows on a day with no neighbour to join, and on the latest day; every day keeps
        // a wider invisible target for its hover title.
        const alone = shown[i - 1]?.mood == null && shown[i + 1]?.mood == null;
        const cx = x0 + i * SLOT + SLOT / 2;
        return (
          <g key={d.day}>
            {(alone || i === lastWithMood) && (
              <circle className="spark-point" cx={cx} cy={y(d.mood)} r={1.75} />
            )}
            <circle className="spark-hit-point" cx={cx} cy={y(d.mood)} r={SLOT / 2}>
              <title>{dayTitle(d)}</title>
            </circle>
          </g>
        );
      })}
    </svg>
  );
}
