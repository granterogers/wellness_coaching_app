// What the client's Progress tab shows (DECISIONS 2026-12-30): twelve weeks in the orbit's language,
// their feelings over time, and a short summary of each month. Everything is worked out from what the
// client already reads under their own RLS (progress_days, their feelings and reflections), so there
// is no new table and nothing to drift. Calm by rule: a day with nothing done is simply not lit, a
// quiet month is never "missed", and feelings are described, never judged.
import type { Mood } from './practice';
import {
  levelOf,
  streakByDay,
  totalPoints,
  type GameSettings,
  type ProgressDay,
  type Streak,
  type StreakDay,
} from './points';
import { addDays, daysBetween, isoWeekStart, type LocalDate } from './time';

/** Weeks the practice orbits and the feeling line cover, ending with the client's current week. */
export const PROGRESS_WEEKS = 12;
/** The month just ended leads the tab until this day of the new month (1st to 7th). */
export const SUMMARY_DAYS = 7;
/** Past months listed (the feelings are read back this far, and one month more for the trend). */
export const PAST_MONTHS = 12;
/** A change in the average feeling smaller than this reads as "much the same". */
export const TREND_STEP = 0.3;

/**
 * A day in the twelve weeks. Only `done` and `partial` are lit; `open` (something was asked, none
 * of it done yet) is an unlit point, as on Today's orbit, never a mark of its own.
 */
export type DayMark = 'before' | 'future' | 'free' | 'rest' | 'open' | 'partial' | 'done';

export interface WeekOrbit {
  /** The week's Monday. */
  start: LocalDate;
  /** Monday first. */
  days: DayMark[];
  /** The client's current week. */
  current: boolean;
  /** Days with something done or partly done, and rest days taken. */
  practised: number;
  rested: number;
}

const count = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);

/** One row per day: a repeated day keeps its last row, as the points read it. */
const byDay = (days: readonly ProgressDay[]) => new Map(days.map((d) => [d.day, d]));

export function dayMark(
  row: ProgressDay | undefined,
  day: LocalDate,
  startedOn: LocalDate,
  today: LocalDate,
): DayMark {
  if (day > today) return 'future';
  if (day < startedOn) return 'before';
  if (!row) return 'free';
  const due = count(row.due);
  const done = count(row.done);
  const ticked = done + count(row.partial);
  // Showing up comes first: a practice done on a rest day still lights.
  if (ticked > 0) return due > 0 && done < due ? 'partial' : 'done';
  if (row.rest) return 'rest';
  return due > 0 ? 'open' : 'free';
}

/** The first Monday of the twelve weeks ending with `today`'s week. */
export function weeksFrom(today: LocalDate): LocalDate {
  return addDays(isoWeekStart(today), -7 * (PROGRESS_WEEKS - 1));
}

/** Coaching began after the twelve weeks' first week: they start with its week, "since you began". */
export function beganWithin(startedOn: LocalDate, today: LocalDate): boolean {
  return isoWeekStart(startedOn) > weeksFrom(today);
}

/**
 * Up to twelve weeks, oldest first, each Monday first: from the week coaching began when that is
 * nearer (a new client sees their own weeks, not empty ones), and always this week.
 */
export function twelveWeeks(
  days: readonly ProgressDay[],
  startedOn: LocalDate,
  today: LocalDate,
): WeekOrbit[] {
  const rows = byDay(days);
  const from = weeksFrom(today);
  const weeks = Array.from({ length: PROGRESS_WEEKS }, (_, w) => {
    const start = addDays(from, 7 * w);
    const marks = Array.from({ length: 7 }, (_, i) => {
      const day = addDays(start, i);
      return dayMark(rows.get(day), day, startedOn, today);
    });
    return {
      start,
      days: marks,
      current: w === PROGRESS_WEEKS - 1,
      practised: marks.filter((m) => m === 'done' || m === 'partial').length,
      rested: marks.filter((m) => m === 'rest').length,
    };
  });
  return weeks.filter((w) => w.current || !w.days.every((m) => m === 'before'));
}

/** Days practised and rest days taken across the weeks. */
export function weeksTotals(weeks: readonly WeekOrbit[]): { practised: number; rested: number } {
  return weeks.reduce(
    (sum, w) => ({ practised: sum.practised + w.practised, rested: sum.rested + w.rested }),
    { practised: 0, rested: 0 },
  );
}

/** A feeling given with a tick: the day the practice was for, and the feeling (1–5). */
export interface FeelingEntry {
  day: LocalDate;
  mood: number;
}

const validMood = (m: number) => Number.isInteger(m) && m >= 1 && m <= 5;

/** The feeling nearest an average, as one of the five. */
export function moodOf(average: number): Mood {
  return Math.min(5, Math.max(1, Math.round(average))) as Mood;
}

const average = (moods: readonly number[]) =>
  moods.length === 0 ? null : moods.reduce((a, b) => a + b, 0) / moods.length;

/** The average feeling of each of the twelve weeks ending with `today`'s, oldest first; null with none. */
export function weeklyFeelings(feelings: readonly FeelingEntry[], today: LocalDate): (number | null)[] {
  const from = weeksFrom(today);
  const weeks: number[][] = Array.from({ length: PROGRESS_WEEKS }, () => []);
  for (const f of feelings) {
    if (!validMood(f.mood) || f.day < from || f.day > today) continue;
    weeks[Math.floor(daysBetween(from, f.day) / 7)]?.push(f.mood);
  }
  return weeks.map(average);
}

/** The feeling given most often; a tie goes to the lighter one. Null with none. */
export function commonMood(moods: readonly number[]): Mood | null {
  const counts = new Map<number, number>();
  for (const m of moods) if (validMood(m)) counts.set(m, (counts.get(m) ?? 0) + 1);
  let best: Mood | null = null;
  let most = 0;
  for (const [mood, n] of counts)
    if (n > most || (n === most && best !== null && mood > best)) {
      best = mood as Mood;
      most = n;
    }
  return best;
}

export type Trend = 'lighter' | 'same' | 'heavier';

/** How the later feelings compare with the earlier ones, on average; null unless both have some. */
export function feelingTrend(earlier: readonly number[], later: readonly number[]): Trend | null {
  const a = average(earlier.filter(validMood));
  const b = average(later.filter(validMood));
  if (a === null || b === null) return null;
  if (b - a >= TREND_STEP) return 'lighter';
  if (a - b >= TREND_STEP) return 'heavier';
  return 'same';
}

/** What the feeling line says in words: the feeling given most often, and lately against before. */
export function feelingsInWords(
  feelings: readonly FeelingEntry[],
  today: LocalDate,
): { mood: Mood | null; trend: Trend | null } {
  const from = weeksFrom(today);
  // "Lately": the last four weeks, against the eight before them.
  const lately = addDays(from, 7 * (PROGRESS_WEEKS - 4));
  const shown = feelings.filter((f) => validMood(f.mood) && f.day >= from && f.day <= today);
  return {
    mood: commonMood(shown.map((f) => f.mood)),
    trend: feelingTrend(
      shown.filter((f) => f.day < lately).map((f) => f.mood),
      shown.filter((f) => f.day >= lately).map((f) => f.mood),
    ),
  };
}

/** A calendar month, `YYYY-MM`. */
export type Month = string & { readonly __brand: 'Month' };

export const monthOf = (day: LocalDate) => day.slice(0, 7) as Month;

/** The month's first and last days. */
export function monthDays(month: Month): { from: LocalDate; to: LocalDate } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01` as LocalDate, to: `${month}-${String(last).padStart(2, '0')}` as LocalDate };
}

export function previousMonth(month: Month): Month {
  return monthOf(addDays(monthDays(month).from, -1));
}

/**
 * The months to list, newest first: each month before `today`'s that coaching had begun by, at most
 * PAST_MONTHS of them.
 */
export function pastMonths(startedOn: LocalDate, today: LocalDate): Month[] {
  const months: Month[] = [];
  for (
    let month = previousMonth(monthOf(today));
    months.length < PAST_MONTHS && monthDays(month).to >= startedOn;
    month = previousMonth(month)
  )
    months.push(month);
  return months;
}

/** The month that leads the tab: the one just ended, from the 1st to the 7th; otherwise none. */
export function featuredMonth(startedOn: LocalDate, today: LocalDate): Month | null {
  if (Number(today.slice(8, 10)) > SUMMARY_DAYS) return null;
  return pastMonths(startedOn, today)[0] ?? null;
}

/** The first day the feelings are read from: enough for every month listed and the one before. */
export function feelingsFrom(today: LocalDate): LocalDate {
  let month = monthOf(today);
  for (let i = 0; i <= PAST_MONTHS; i++) month = previousMonth(month);
  const weeks = weeksFrom(today);
  const first = monthDays(month).from;
  return weeks < first ? weeks : first;
}

export interface MonthSummary {
  month: Month;
  /** Days with something done or partly done. */
  daysPractised: number;
  /** Practices done or partly done (no more than were due on each day). */
  practices: number;
  restDays: number;
  /** The feeling given most often, and how the month's feelings compare with the month before. */
  mood: Mood | null;
  trend: Trend | null;
  /** The level reached by the month's end. */
  level: number;
  /** The longest the streak stood during the month; null with the streak off or none at all. */
  streak: { mode: Streak['mode']; length: number } | null;
}

/** What the month summaries are worked out from: the points' history, feelings and settings. */
export interface MonthsInput {
  days: readonly ProgressDay[];
  reflectionWeeks: readonly LocalDate[];
  feelings: readonly FeelingEntry[];
  startedOn: LocalDate;
  settings: GameSettings;
}

export function monthSummary(input: MonthsInput & { month: Month }): MonthSummary {
  return monthSummaries([input.month], input)[0] as MonthSummary;
}

/**
 * Every month asked for, in order, from one pass over the history for the streak (so twelve months
 * of a long history stay quick on a phone).
 */
export function monthSummaries(months: readonly Month[], input: MonthsInput): MonthSummary[] {
  const { startedOn, settings } = input;
  const rows = [...byDay(input.days).values()].sort((x, y) => (x.day < y.day ? -1 : 1));
  const rowOf = new Map(rows.map((d) => [d.day, d]));
  const last = months.reduce<LocalDate | null>((m, month) => {
    const { to } = monthDays(month);
    return m === null || to > m ? to : m;
  }, null);
  const streaks = last === null ? null : streakByDay(rows, startedOn, last, settings);
  const moodsIn = (m: Month) => {
    const r = monthDays(m);
    return input.feelings.filter((f) => f.day >= r.from && f.day <= r.to).map((f) => f.mood);
  };
  return months.map((month) => {
    const { from, to } = monthDays(month);
    let daysPractised = 0;
    let practices = 0;
    let restDays = 0;
    for (const d of rows) {
      if (d.day < from || d.day > to || d.day < startedOn) continue;
      const due = count(d.due);
      const done = Math.min(count(d.done), due);
      const partial = Math.min(count(d.partial), due - done);
      if (done + partial > 0) daysPractised += 1;
      practices += done + partial;
      if (d.rest) restDays += 1;
    }
    const moods = moodsIn(month);
    const level = levelOf(
      totalPoints(
        rows.filter((d) => d.day <= to),
        input.reflectionWeeks.filter((w) => w <= to),
      ),
    ).level;
    return {
      month,
      daysPractised,
      practices,
      restDays,
      mood: commonMood(moods),
      trend: feelingTrend(moodsIn(previousMonth(month)), moods),
      level,
      streak: longestIn(streaks, rowOf, startedOn, from < startedOn ? startedOn : from, to, settings),
    };
  });
}

/** Showed up, as the streak counts it: something done or partly done, or a rest day taken. */
const showedUp = (d: ProgressDay | undefined) =>
  d !== undefined && (count(d.done) + count(d.partial) > 0 || d.rest);

/**
 * The longest the streak stood on any day from `from` to `to`, as the client saw it that day, among
 * runs that hold a day they showed up in the month: a run that ended before the month began isn't
 * the month's, so a quiet month has none. Null with the streak off, or with none to show.
 */
function longestIn(
  streaks: readonly StreakDay[] | null,
  rows: ReadonlyMap<string, ProgressDay>,
  startedOn: LocalDate,
  from: LocalDate,
  to: LocalDate,
  settings: GameSettings,
): MonthSummary['streak'] {
  if (streaks === null || settings.streak === 'none' || to < from) return null;
  const mode = settings.streak;
  const shown: LocalDate[] = [];
  // Read through a function, not `(shown[k] as LocalDate) > x`: Stryker drops the brackets when it
  // instruments the comparison, and `x as LocalDate < y` no longer parses (a type argument).
  const shownAt = (i: number): LocalDate => shown[i] as LocalDate;
  let best = 0;
  for (let day = from, n = daysBetween(startedOn, from); day <= to; day = addDays(day, 1), n++) {
    if (showedUp(rows.get(day))) shown.push(day);
    const s = streaks[n];
    if (!s || s.current <= best) continue;
    // The latest day shown up that the run can reach: only days of the week in progress (or today)
    // can be past its end, so this looks back a few steps at most.
    let k = shown.length - 1;
    while (k >= 0 && shownAt(k) > s.until) k--;
    if (k >= 0 && shownAt(k) >= s.since) best = s.current;
  }
  return best > 0 ? { mode, length: best } : null;
}
