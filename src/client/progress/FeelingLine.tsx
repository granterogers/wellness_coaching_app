import { MOODS, type Mood } from '@/shared/practice';
import { moodOf, weeksFrom } from '@/shared/progressView';
import { addDays, type LocalDate } from '@/shared/time';
import { MoodGlyph } from '@/ui/Glyph';

const WIDTH = 330;
const HEIGHT = 100;
const PAD_X = 15;
const PAD_Y = 10;
const x = (i: number, n: number) => PAD_X + (n <= 1 ? 0 : (i * (WIDTH - 2 * PAD_X)) / (n - 1));
const y = (mood: number) => PAD_Y + ((5 - mood) * (HEIGHT - 2 * PAD_Y)) / 4;

/**
 * The client's feelings over the twelve weeks: one point per week at its average feeling, joined
 * where weeks follow each other, over five faint lines, the lightest feeling at the top. A week
 * with no feeling given leaves a gap, nothing more. Screen readers get the same as a list.
 */
export function FeelingLine({
  weeks,
  today,
  label,
  moodName,
  weekName,
}: {
  weeks: readonly (number | null)[];
  today: LocalDate;
  label: string;
  moodName: (mood: Mood) => string;
  weekName: (monday: LocalDate) => string;
}) {
  const n = weeks.length;
  // One path per run of weeks with a feeling.
  let d = '';
  weeks.forEach((w, i) => {
    if (w === null) return;
    d += `${i > 0 && weeks[i - 1] !== null ? 'L' : 'M'}${x(i, n).toFixed(1)} ${y(w).toFixed(1)}`;
  });
  const from = weeksFrom(today);
  return (
    <figure className="feel-line">
      <div className="feel-line-chart" aria-hidden="true">
        <span className="feel-line-scale">
          <MoodGlyph mood={5} />
          <MoodGlyph mood={1} />
        </span>
        {/* Stretched to the width at a fixed height: every stroke keeps its width (non-scaling),
            and each week's point is a round-capped dot, so it stays round. */}
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" focusable="false">
          {MOODS.map((m) => (
            <line key={m} className="feel-guide" x1={0} x2={WIDTH} y1={y(m)} y2={y(m)} />
          ))}
          {d && <path className="feel-path" d={d} data-testid="feel-path" />}
          {weeks.map((w, i) =>
            w === null ? null : (
              <path
                key={i}
                className="feel-point"
                d={`M${x(i, n).toFixed(1)} ${y(w).toFixed(1)}h0.01`}
                data-testid="feel-point"
              />
            ),
          )}
        </svg>
      </div>
      <figcaption className="sr-only">
        {label}
        <ul>
          {weeks.map((w, i) =>
            w === null ? null : (
              <li key={i}>
                {weekName(addDays(from, 7 * i))}: {moodName(moodOf(w))}
              </li>
            ),
          )}
        </ul>
      </figcaption>
    </figure>
  );
}
