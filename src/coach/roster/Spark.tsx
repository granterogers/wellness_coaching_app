import type { SparkDay } from './roster';

// Two small single-series charts per roster row (brief §10). One series each, so no legend: the
// column header names it and the accessible name states the plain fact. Each day keeps a
// hover title with its own figures. Geometry is in viewBox units; strokes and size come from
// tokens (app.css .spark).

const SLOT = 8; // one day's width in viewBox units
const H = 24;
const BAR = 4;
const FLOOR = 1; // a day with something due but nothing done still shows as a low mark

/** Practices done per day: a bar for the share done, a hollow dot for a rest day. */
export function CompletionSpark({
  days,
  label,
  dayTitle,
}: {
  days: readonly SparkDay[];
  label: string;
  dayTitle: (d: SparkDay) => string;
}) {
  return (
    <svg
      className="spark"
      viewBox={`0 0 ${String(days.length * SLOT)} ${String(H)}`}
      role="img"
      aria-label={label}
    >
      <line className="spark-base" x1={0} x2={days.length * SLOT} y1={H - 0.5} y2={H - 0.5} />
      {days.map((d, i) => {
        const x = i * SLOT + (SLOT - BAR) / 2;
        const cx = i * SLOT + SLOT / 2;
        if (d.rest)
          return (
            <circle key={d.day} className="spark-rest" cx={cx} cy={H - 3} r={1.75}>
              <title>{dayTitle(d)}</title>
            </circle>
          );
        if (d.due === 0)
          return (
            <rect key={d.day} className="spark-hit" x={i * SLOT} y={0} width={SLOT} height={H}>
              <title>{dayTitle(d)}</title>
            </rect>
          );
        const h = Math.max(FLOOR, (d.done / d.due) * (H - 2));
        return (
          <g key={d.day}>
            <rect
              className={d.done > 0 ? 'spark-bar' : 'spark-miss'}
              x={x}
              y={H - 1 - h}
              width={BAR}
              height={h}
              rx={1}
            />
            <rect className="spark-hit" x={i * SLOT} y={0} width={SLOT} height={H}>
              <title>{dayTitle(d)}</title>
            </rect>
          </g>
        );
      })}
    </svg>
  );
}

/** Average feeling per day (1–5) as a line, broken where no feeling was given. */
export function MoodSpark({
  days,
  label,
  dayTitle,
}: {
  days: readonly SparkDay[];
  label: string;
  dayTitle: (d: SparkDay) => string;
}) {
  const y = (mood: number) => H - 2 - ((mood - 1) / 4) * (H - 4);
  const runs: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  days.forEach((d, i) => {
    if (d.mood === null) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push({ x: i * SLOT + SLOT / 2, y: y(d.mood) });
  });
  if (run.length) runs.push(run);
  return (
    <svg
      className="spark"
      viewBox={`0 0 ${String(days.length * SLOT)} ${String(H)}`}
      role="img"
      aria-label={label}
    >
      <line className="spark-mid" x1={0} x2={days.length * SLOT} y1={y(3)} y2={y(3)} />
      {runs.map((r) =>
        r.length === 1 ? null : (
          <polyline
            key={String(r[0]?.x)}
            className="spark-line"
            points={r.map((p) => `${String(p.x)},${String(p.y)}`).join(' ')}
          />
        ),
      )}
      {days.map((d, i) => {
        if (d.mood === null) return null;
        // A point shows on a day with no neighbour to join, and on the latest day; every day keeps
        // a wider invisible target for its hover title.
        const alone = days[i - 1]?.mood == null && days[i + 1]?.mood == null;
        const last = days.slice(i + 1).every((n) => n.mood === null);
        const cx = i * SLOT + SLOT / 2;
        return (
          <g key={d.day}>
            {(alone || last) && <circle className="spark-point" cx={cx} cy={y(d.mood)} r={1.75} />}
            <circle className="spark-hit-point" cx={cx} cy={y(d.mood)} r={SLOT / 2}>
              <title>{dayTitle(d)}</title>
            </circle>
          </g>
        );
      })}
    </svg>
  );
}
