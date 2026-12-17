// Points, levels and the streak (DECISIONS 2026-12-17): finishing a practice should feel like
// progress, not a chore. Everything is worked out from what the client already records (ticks,
// feelings, notes, rest days, reflections), so there is no ledger to edit or drift. Calm by design:
// nothing is ever taken away, a missed day is simply not counted, and a streak that ends starts
// again. Pure, so the screens only render and the coach's roster can use the same rules.
import { addDays, daysBetween, isoWeekStart, type LocalDate } from './time';

/** What earns points. A partly done practice still counts: showing up is the habit. */
export const POINTS = {
  done: 10,
  partial: 5,
  /** A feeling given with a tick. */
  feeling: 2,
  /** A written or spoken note with a tick. */
  note: 3,
  /** Every practice due that day done. */
  fullDay: 10,
  /** A rest day taken: rest is practice too. */
  rest: 5,
  /** The weekly reflection. */
  reflection: 15,
} as const;

/** One of the client's days, from their own records. */
export interface ProgressDay {
  day: LocalDate;
  /** Practices due that day (programme items), and how many were done or partly done. */
  due: number;
  done: number;
  partial: number;
  /** Ticks that day with a feeling, and with a note (written or a voice note). */
  feelings: number;
  notes: number;
  /** The client took this day as a rest day. */
  rest: boolean;
}

export type StreakMode =
  /** Weeks in a row hitting a weekly target of days; rest days count as days. The default. */
  | 'weekly'
  /** Days in a row with practice; rest days, days with nothing due and a few pause days a month keep it. */
  | 'protected'
  /** Days in a row with practice; rest days and days with nothing due keep it, nothing else does. */
  | 'daily'
  /** No streak shown. */
  | 'none';

/** What the coach sets per client (the defaults are for anyone the coach hasn't set). */
export interface GameSettings {
  streak: StreakMode;
  /** Days a week (1–7) that make a week count, for the weekly streak. */
  weeklyTarget: number;
  /** Missed days a calendar month the protected daily streak forgives (0–4). */
  pauseDays: number;
}

export const DEFAULT_SETTINGS: GameSettings = { streak: 'weekly', weeklyTarget: 5, pauseDays: 2 };
export const WEEKLY_TARGET_RANGE = { min: 1, max: 7 } as const;
export const PAUSE_DAYS_RANGE = { min: 0, max: 4 } as const;

/** A day's points, before the weekly reflection. */
export function dayPoints(d: ProgressDay): number {
  const done = Math.min(d.done, d.due);
  const partial = Math.min(d.partial, d.due - done);
  let points = done * POINTS.done + partial * POINTS.partial;
  // Feelings and notes come with ticks: no more of either than there are ticks.
  points += Math.min(d.feelings, done + partial) * POINTS.feeling;
  points += Math.min(d.notes, done + partial) * POINTS.note;
  if (d.due > 0 && done === d.due && !d.rest) points += POINTS.fullDay;
  if (d.rest) points += POINTS.rest;
  return points;
}

/** All points: every day's, plus each week's reflection (one per week, however often edited). */
export function totalPoints(days: readonly ProgressDay[], reflectionWeeks: readonly LocalDate[]): number {
  const weeks = new Set(reflectionWeeks.map((w) => isoWeekStart(w)));
  return days.reduce((sum, d) => sum + dayPoints(d), 0) + weeks.size * POINTS.reflection;
}

/**
 * Points to reach a level: level 1 at 0, then 100, 250, 450, 700… Each level asks a little more
 * than the last (25 × (n − 1) × (n + 2)), so early levels come within days and later ones still move.
 */
export function levelFloor(level: number): number {
  return 25 * (level - 1) * (level + 2);
}

export interface Level {
  level: number;
  /** Points at the start of this level and at the next. */
  floor: number;
  next: number;
  /** How far through this level, 0 to under 1: drawn as the orbit's brightness, never a number. */
  progress: number;
}

export function levelOf(points: number): Level {
  const p = Math.max(0, Math.floor(points));
  // Solve 25(n − 1)(n + 2) ≤ p for the largest n, then step to be exact at the edges.
  let level = Math.max(1, Math.floor((-1 + Math.sqrt(9 + (4 * p) / 25)) / 2));
  while (levelFloor(level + 1) <= p) level += 1;
  while (level > 1 && levelFloor(level) > p) level -= 1;
  const floor = levelFloor(level);
  const next = levelFloor(level + 1);
  return { level, floor, next, progress: (p - floor) / (next - floor) };
}

export interface Streak {
  mode: Exclude<StreakMode, 'none'>;
  /** Weeks (weekly) or days (daily modes) in a row, up to now. */
  current: number;
  /** The longest there has been. */
  best: number;
  /** The week or day in progress already counts. */
  todayCounts: boolean;
}

/** A day the client showed up for: something done or partly done, or a rest day taken. */
const showedUp = (d: ProgressDay | undefined) => d !== undefined && (d.done + d.partial > 0 || d.rest);

/**
 * The streak, from the client's first day to today. The day or week in progress never breaks it:
 * it adds to the streak once it counts, and otherwise waits. Null when the coach turned it off.
 */
export function streakOf(
  days: readonly ProgressDay[],
  startedOn: LocalDate,
  today: LocalDate,
  settings: GameSettings,
): Streak | null {
  if (settings.streak === 'none' || today < startedOn) return null;
  const byDay = new Map(days.map((d) => [d.day, d]));
  return settings.streak === 'weekly'
    ? weeklyStreak(byDay, startedOn, today, clamp(settings.weeklyTarget, WEEKLY_TARGET_RANGE))
    : dailyStreak(
        byDay,
        startedOn,
        today,
        settings.streak,
        settings.streak === 'protected' ? clamp(settings.pauseDays, PAUSE_DAYS_RANGE) : 0,
      );
}

const clamp = (n: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, Math.round(n)));

function weeklyStreak(
  byDay: ReadonlyMap<string, ProgressDay>,
  startedOn: LocalDate,
  today: LocalDate,
  target: number,
): Streak {
  let current = 0;
  let best = 0;
  let todayCounts = false;
  const thisWeek = isoWeekStart(today);
  for (let week = isoWeekStart(startedOn); week <= thisWeek; week = addDays(week, 7)) {
    let shown = 0;
    let available = 0;
    for (let i = 0; i < 7; i++) {
      const day = addDays(week, i);
      if (day < startedOn) continue;
      available += 1;
      if (showedUp(byDay.get(day))) shown += 1;
    }
    // The first week asks no more days than were left in it after the client started.
    const counts = shown >= Math.min(target, available);
    if (week === thisWeek) {
      todayCounts = counts;
      if (counts) current += 1;
    } else current = counts ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return { mode: 'weekly', current, best, todayCounts };
}

function dailyStreak(
  byDay: ReadonlyMap<string, ProgressDay>,
  startedOn: LocalDate,
  today: LocalDate,
  mode: 'protected' | 'daily',
  pauseDays: number,
): Streak {
  let current = 0;
  let best = 0;
  let todayCounts = false;
  let month = '';
  let paused = 0;
  for (let n = 0, day = startedOn; n <= daysBetween(startedOn, today); n++, day = addDays(day, 1)) {
    if (day.slice(0, 7) !== month) {
      month = day.slice(0, 7);
      paused = 0;
    }
    const d = byDay.get(day);
    // A day with nothing due keeps the streak (and adds to it), as a rest day does.
    const kept = showedUp(d) || (d?.due ?? 0) === 0;
    if (day === today) {
      todayCounts = showedUp(d);
      if (todayCounts) current += 1;
    } else if (kept) current += 1;
    else if (paused < pauseDays)
      paused += 1; // forgiven: kept, not added to
    else current = 0;
    best = Math.max(best, current);
  }
  return { mode, current, best, todayCounts };
}

/** Streak lengths worth a card: a few early ones, then every so often. */
export const STREAK_MILESTONES = {
  weekly: [2, 4, 8, 12, 26, 52],
  daily: [7, 14, 30, 60, 100, 200, 365],
} as const;

export type Milestone =
  { kind: 'level'; level: number } | { kind: 'streak'; mode: Streak['mode']; length: number };

/**
 * What was reached between two moments (before and after a tick, say), for the milestone cards:
 * each new level, and a streak reaching one of its milestones. Oldest first.
 */
export function milestonesBetween(
  before: { points: number; streak: Streak | null },
  after: { points: number; streak: Streak | null },
): Milestone[] {
  const out: Milestone[] = [];
  const from = levelOf(before.points).level;
  const to = levelOf(after.points).level;
  for (let level = from + 1; level <= to; level++) out.push({ kind: 'level', level });
  const s = after.streak;
  if (s && before.streak?.mode === s.mode) {
    const marks = s.mode === 'weekly' ? STREAK_MILESTONES.weekly : STREAK_MILESTONES.daily;
    for (const length of marks)
      if (before.streak.current < length && s.current >= length)
        out.push({ kind: 'streak', mode: s.mode, length });
  }
  return out;
}

/** What a tick adds, for the points that rise as a practice is ticked. */
export function pointsForTick(
  day: ProgressDay,
  tick: { status: 'done' | 'partial'; feeling: boolean; note: boolean },
): number {
  const after: ProgressDay = {
    ...day,
    done: day.done + (tick.status === 'done' ? 1 : 0),
    partial: day.partial + (tick.status === 'partial' ? 1 : 0),
    feelings: day.feelings + (tick.feeling ? 1 : 0),
    notes: day.notes + (tick.note ? 1 : 0),
  };
  return dayPoints(after) - dayPoints(day);
}
