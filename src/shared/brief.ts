// The printable pre-session brief (brief §10): one page the coach reads before a session. The last
// fortnight against the one before, the practice that is slipping, what the client said, their
// latest reflection and what is still to hear. Pure, from what the client detail already read
// (through the coach's RLS: consent and the link's window).
import {
  heatmap,
  moodAverageOf,
  moodSeries,
  practiceRates,
  type Feeling,
  type PracticeRate,
  type WeekReflection,
} from './clientDetail';
import type { WeekItem } from './week';
import { addDays, type LocalDate } from './time';

/** The fortnight the brief looks back over, compared with the fortnight before it. */
export const BRIEF_DAYS = 14;
/** At most this many of the client's own words (feelings with a note), newest first. */
export const BRIEF_NOTES = 4;
/** A practice is called slipping only once it was due this many times in 28 days. */
export const SLIPPING_MIN_DUE = 4;
/** ...and done at most this share of them. */
export const SLIPPING_MAX_PERCENT = 50;
/** Longest a quoted note runs on the page before it is cut short (the rest is on their page). */
export const EXCERPT_SHORT = 280;
export const EXCERPT_LONG = 600;

/**
 * The text cut to at most `max` characters, at a word boundary, with "…" when cut; so a brief at
 * the database's longest notes still prints on a page or two.
 */
export function excerpt(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const cut = trimmed.slice(0, max - 1);
  const space = cut.search(/\s\S*$/);
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export interface Fortnight {
  from: LocalDate;
  to: LocalDate;
  /** Days with something due (rest days aside), and the days any of it was done. */
  scheduled: number;
  practised: number;
  restDays: number;
  /** Average of the feelings shared, or null with none. */
  mood: number | null;
}

export interface Brief {
  last: Fortnight;
  before: Fortnight;
  /** Done least, among practices due often enough to say (28 days): the one to ask about. */
  slipping: PracticeRate | null;
  /** Feelings with a note in the last fortnight, newest first, at most `BRIEF_NOTES`. */
  said: Feeling[];
  /** How many feelings with a note the fortnight had in all. */
  saidCount: number;
  /** The latest reflection with words in it, from the last four weeks. */
  reflection: WeekReflection | null;
}

function fortnight(
  days: ReturnType<typeof heatmap>,
  points: ReturnType<typeof moodSeries>,
  from: LocalDate,
  to: LocalDate,
): Fortnight {
  let scheduled = 0;
  let practised = 0;
  let restDays = 0;
  for (const d of days.flat()) {
    if (d.day < from || d.day > to) continue;
    if (d.kind === 'rest') restDays += 1;
    if (d.kind !== 'due') continue;
    scheduled += 1;
    if (d.done + d.partial > 0) practised += 1;
  }
  return { from, to, scheduled, practised, restDays, mood: moodAverageOf(points, from, to) };
}

export function sessionBrief(input: {
  items: readonly WeekItem[];
  restDays: readonly LocalDate[];
  feelings: readonly Feeling[];
  reflections: readonly WeekReflection[];
  /** The last day the brief covers: today, or an ended link's last day. */
  today: LocalDate;
  /** False for an ended link, whose last day is over: it counts in full. */
  underWay?: boolean;
  language: string;
}): Brief {
  const { today } = input;
  const lastFrom = addDays(today, -(BRIEF_DAYS - 1));
  const beforeTo = addDays(lastFrom, -1);
  const beforeFrom = addDays(beforeTo, -(BRIEF_DAYS - 1));
  // Today is usually still under way: a practice not yet done today isn't counted as due (one done
  // is), so a morning brief doesn't read as a day missed.
  const underWay = input.underWay ?? true;
  const items = input.items.filter((i) => !underWay || i.day !== today || i.status !== null || i.rest_day);
  const days = heatmap(items, input.restDays, today);
  const points = moodSeries(input.feelings, beforeFrom, today);

  // Least done first; among equals, the one due most (the list's own order). Due at least
  // SLIPPING_MIN_DUE times, so every percent here is a number.
  let slipping: PracticeRate | null = null;
  for (const r of practiceRates(items, input.restDays, today, input.language, underWay)) {
    const percent = Number(r.percent);
    if (r.due < SLIPPING_MIN_DUE || percent > SLIPPING_MAX_PERCENT) continue;
    if (slipping === null || percent < Number(slipping.percent)) slipping = r;
  }

  const withWords = input.feelings
    .filter((f) => f.day >= lastFrom && f.day <= today && (f.note ?? '').trim() !== '')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);

  // Weeks that overlap the last four: started at most six days before them.
  const reflectionFrom = addDays(today, -(2 * BRIEF_DAYS - 1) - 6);
  const reflection =
    input.reflections
      .filter((r) => (r.text ?? '').trim() !== '' && r.weekStart <= today && r.weekStart >= reflectionFrom)
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || b.id - a.id)[0] ?? null;

  return {
    last: fortnight(days, points, lastFrom, today),
    before: fortnight(days, points, beforeFrom, beforeTo),
    slipping,
    said: withWords.slice(0, BRIEF_NOTES),
    saidCount: withWords.length,
    reflection,
  };
}
