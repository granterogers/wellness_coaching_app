// Points, levels and the streak (DECISIONS 2026-12-17): finishing a practice should feel like
// progress, not a chore. Everything is worked out from what the client already records (ticks,
// feelings, notes, rest days, reflections), so there is no ledger to edit or drift. Calm by design:
// nothing is ever taken away, a missed day is simply not counted, and a streak that ends starts
// again. Pure, so the screens only render and the coach's roster can use the same rules.
import type { TickStatus } from './queue';
import { addDays, daysBetween, isoWeekStart, type LocalDate } from './time';

/** What earns points. A partly done practice still counts: showing up is the habit. */
export const POINTS = {
  done: 10,
  partial: 5,
  /** A feeling given with a tick. */
  feeling: 2,
  /** A written or recorded (voice or video) note with a tick's feeling. */
  note: 3,
  /** Every practice due that day done. */
  fullDay: 10,
  /**
   * A rest day taken: rest is practice too. It stands in for the full-day bonus, never below it: a
   * day already full keeps its 10 (DECISIONS 2026-12-28).
   */
  rest: 5,
  /** The weekly reflection. */
  reflection: 15,
} as const;

/** Points are capped here, so a bad input can never run the level maths away. */
export const MAX_POINTS = 10_000_000;

/**
 * One of the client's days, from their own records. The history passed to the streak has a row for
 * every day from the client's first to today; a day without a row is read as missed. `due` counts
 * every practice the schedule asked for that day, ended programmes and old item versions included,
 * so a past day's points never shrink; days with nothing asked (no programme yet, logging paused)
 * arrive with `due` 0.
 */
export interface ProgressDay {
  day: LocalDate;
  /** Practices due that day, and how many were done or partly done. */
  due: number;
  done: number;
  partial: number;
  /** Ticks that day with a feeling, and with a note (written, or a voice or video note sent with it). */
  feelings: number;
  notes: number;
  /** The client took this day as a rest day. */
  rest: boolean;
}

export type StreakMode =
  /** Weeks in a row hitting a weekly target of days. The default. */
  | 'weekly'
  /** Days in a row with practice or rest; a few pause days a month forgive a missed day. */
  | 'protected'
  /** Days in a row with practice or rest; a missed day starts it again. */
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

const count = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);

/** A day's points, before the weekly reflection. */
export function dayPoints(d: ProgressDay): number {
  const due = count(d.due);
  const done = Math.min(count(d.done), due);
  const partial = Math.min(count(d.partial), due - done);
  let points = done * POINTS.done + partial * POINTS.partial;
  // Feelings and notes come with ticks: no more of either than there are ticks.
  points += Math.min(count(d.feelings), done + partial) * POINTS.feeling;
  points += Math.min(count(d.notes), done + partial) * POINTS.note;
  // A day's bonus: the full day's or the rest day's, whichever is more, so taking a rest day after
  // finishing everything never takes points away (and nothing counts twice).
  const full = due > 0 && done === due ? POINTS.fullDay : 0;
  return points + Math.max(full, d.rest ? POINTS.rest : 0);
}

/** One row per day: a repeated day keeps its last row, as the streak reads it. */
function byDay(days: readonly ProgressDay[]): Map<string, ProgressDay> {
  return new Map(days.map((d) => [d.day, d]));
}

/** All points: every day's, plus each week's reflection (one per week, however often saved). */
export function totalPoints(days: readonly ProgressDay[], reflectionWeeks: readonly LocalDate[]): number {
  const weeks = new Set(reflectionWeeks.map((w) => isoWeekStart(w)));
  let sum = weeks.size * POINTS.reflection;
  for (const d of byDay(days).values()) sum += dayPoints(d);
  return Math.min(sum, MAX_POINTS);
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
  const p = Math.min(count(points), MAX_POINTS);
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

/**
 * The best streak worth its own line: only when it is longer than the streak standing now, so the
 * same run is never said twice. Null otherwise, or with the streak off.
 */
export function bestToShow(streak: Streak | null): number | null {
  return streak && streak.best > streak.current ? streak.best : null;
}

type DayKind = 'shown' | 'free' | 'missed';

/**
 * Showed up: something done or partly done, or a rest day taken. Free: nothing was asked. Missed:
 * something was asked and none of it done, or no row at all.
 */
function kindOf(d: ProgressDay | undefined): DayKind {
  if (d === undefined) return 'missed';
  if (count(d.done) + count(d.partial) > 0 || d.rest) return 'shown';
  return count(d.due) === 0 ? 'free' : 'missed';
}

const clamp = (n: number, r: { min: number; max: number }, fallback: number) =>
  Number.isFinite(n) ? Math.min(r.max, Math.max(r.min, Math.round(n))) : fallback;

/**
 * The streak, from the client's first day to today. The day or week in progress never breaks it:
 * it adds once it counts, and otherwise waits. Before the first day, a streak of nothing yet. Null
 * only when the coach turned it off.
 */
export function streakOf(
  days: readonly ProgressDay[],
  startedOn: LocalDate,
  today: LocalDate,
  settings: GameSettings,
): Streak | null {
  if (settings.streak === 'none') return null;
  if (today < startedOn) return { mode: settings.streak, current: 0, best: 0, todayCounts: false };
  const kinds = new Map<string, DayKind>();
  const rows = byDay(days);
  for (let day = startedOn; day <= today; day = addDays(day, 1)) kinds.set(day, kindOf(rows.get(day)));
  if (settings.streak === 'weekly')
    return weeklyStreak(
      kinds,
      startedOn,
      today,
      clamp(settings.weeklyTarget, WEEKLY_TARGET_RANGE, DEFAULT_SETTINGS.weeklyTarget),
    );
  const pauses =
    settings.streak === 'protected'
      ? clamp(settings.pauseDays, PAUSE_DAYS_RANGE, DEFAULT_SETTINGS.pauseDays)
      : 0;
  return dailyStreak(kinds, startedOn, today, settings.streak, pauses);
}

/**
 * A week counts when the client showed up at least once and the days they showed up, plus the days
 * nothing was asked, reach the target (a Monday/Wednesday/Friday plan can reach 5). A first week
 * started midweek asks for its share of the target (5 a week, started Thursday: 3 of its 4 days).
 */
function weeklyStreak(
  kinds: ReadonlyMap<string, DayKind>,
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
    let free = 0;
    let available = 0;
    for (let i = 0; i < 7; i++) {
      const day = addDays(week, i);
      if (day < startedOn) continue;
      available += 1;
      const kind = kinds.get(day);
      if (kind === 'shown') shown += 1;
      if (kind === 'free') free += 1;
    }
    const asked = Math.ceil((target * available) / 7);
    const counts = shown > 0 && shown + free >= asked;
    if (week === thisWeek) {
      todayCounts = counts;
      if (counts) current += 1;
    } else current = counts ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return { mode: 'weekly', current, best, todayCounts };
}

/**
 * Each day showed up adds one; a day with nothing asked keeps the streak without adding to it, and
 * so does a forgiven miss (protected: up to `pauseDays` missed days in each calendar month of the
 * run). A run is the longest stretch ending on a day in which no month has more misses than that:
 * the misses forgiven are always the ones that keep the run going, so showing up on one more day
 * never shortens a streak (spending pause days as they come would: an earlier start could use up a
 * month's pause days before a longer run needed them). The streak is the run ending today (today
 * itself never counts as a miss); the best is the longest run ending on any day. Worked out with a
 * sliding window, so it stays linear in the length of the history.
 */
function dailyStreak(
  kinds: ReadonlyMap<string, DayKind>,
  startedOn: LocalDate,
  today: LocalDate,
  mode: 'protected' | 'daily',
  pauseDays: number,
): Streak {
  const length = daysBetween(startedOn, today) + 1;
  const dayAt: LocalDate[] = [];
  const kindAt: DayKind[] = [];
  for (let n = 0, day = startedOn; n < length; n++, day = addDays(day, 1)) {
    dayAt.push(day);
    // streakOf sets every day from startedOn to today.
    const kind = kinds.get(day) as DayKind;
    // The day in progress waits: not done yet is never a miss.
    kindAt.push(day === today && kind === 'missed' ? 'free' : kind);
  }
  const missesIn = new Map<string, number>();
  let from = 0;
  let shown = 0;
  let best = 0;
  for (let to = 0; to < length; to++) {
    const kind = kindAt[to];
    if (kind === 'shown') shown += 1;
    if (kind === 'missed') {
      const month = (dayAt[to] as LocalDate).slice(0, 7);
      let inMonth = (missesIn.get(month) ?? 0) + 1;
      missesIn.set(month, inMonth);
      // Too many misses in this month: the run starts after enough of them. Only this month can
      // be over, as every earlier day's month was within the limit when it was added.
      while (inMonth > pauseDays) {
        const leaving = kindAt[from];
        if (leaving === 'shown') shown -= 1;
        if (leaving === 'missed') {
          const m = (dayAt[from] as LocalDate).slice(0, 7);
          // Counted when it was added, so it's at least 1.
          const left = (missesIn.get(m) as number) - 1;
          missesIn.set(m, left);
          if (m === month) inMonth = left;
        }
        from += 1;
      }
    }
    best = Math.max(best, shown);
  }
  return { mode, current: shown, best, todayCounts: kinds.get(today) === 'shown' };
}

/**
 * The streak as the client saw it on one day: `streakOf(days, startedOn, day, settings).current`, and
 * the days its run covers (`since` to `until`), when it is more than nothing.
 */
export interface StreakDay {
  day: LocalDate;
  current: number;
  since: LocalDate;
  until: LocalDate;
}

/**
 * The streak as it stood on every day from `startedOn` to `to`, each as `streakOf` gives it with that
 * day as today, in one pass over the history (so a year of months costs one pass, not one per day).
 * Null only when the coach turned the streak off.
 */
export function streakByDay(
  days: readonly ProgressDay[],
  startedOn: LocalDate,
  to: LocalDate,
  settings: GameSettings,
): StreakDay[] | null {
  if (settings.streak === 'none') return null;
  if (to < startedOn) return [];
  const rows = byDay(days);
  const dayAt: LocalDate[] = [];
  const kindAt: DayKind[] = [];
  for (let day = startedOn; day <= to; day = addDays(day, 1)) {
    dayAt.push(day);
    kindAt.push(kindOf(rows.get(day)));
  }
  if (settings.streak === 'weekly') {
    const target = clamp(settings.weeklyTarget, WEEKLY_TARGET_RANGE, DEFAULT_SETTINGS.weeklyTarget);
    return weeklyByDay(dayAt, kindAt, startedOn, target);
  }
  const pauses =
    settings.streak === 'protected'
      ? clamp(settings.pauseDays, PAUSE_DAYS_RANGE, DEFAULT_SETTINGS.pauseDays)
      : 0;
  return dailyByDay(dayAt, kindAt, pauses);
}

/**
 * Weekly, as `weeklyStreak` counts it: on each day, the weeks already counted in a row, plus the
 * week in progress once it counts with the days so far.
 */
function weeklyByDay(
  dayAt: readonly LocalDate[],
  kindAt: readonly DayKind[],
  startedOn: LocalDate,
  target: number,
): StreakDay[] {
  const out: StreakDay[] = [];
  const firstWeek = isoWeekStart(startedOn);
  // Days of the first week before the first day: the week turns every 7 days from there.
  const before = daysBetween(firstWeek, startedOn);
  let run = 0; // weeks counted in a row, before this one
  let runSince = startedOn;
  let since = startedOn; // where this week's part of a run starts
  let beforeWeek = addDays(startedOn, -1); // the day before this week (a run's end if it doesn't count)
  let shown = 0;
  let free = 0;
  let asked = Math.ceil((target * (7 - before)) / 7);
  for (let n = 0; n < dayAt.length; n++) {
    const day = dayAt[n] as LocalDate;
    if (n > 0 && (n + before) % 7 === 0) {
      // A new week: the one before is done.
      if (shown > 0 && shown + free >= asked) {
        if (run === 0) runSince = since;
        run += 1;
      } else run = 0;
      since = day;
      beforeWeek = dayAt[n - 1] as LocalDate;
      shown = 0;
      free = 0;
      asked = target;
    }
    const kind = kindAt[n];
    if (kind === 'shown') shown += 1;
    if (kind === 'free') free += 1;
    const counts = shown > 0 && shown + free >= asked;
    out.push({
      day,
      current: run + (counts ? 1 : 0),
      since: run > 0 ? runSince : since,
      until: counts ? day : beforeWeek,
    });
  }
  return out;
}

/**
 * Daily and protected, as `dailyStreak` counts it: the same sliding window, read on each day with
 * that day's own miss waiting (not done yet is never a miss), then taken as a miss for the days after.
 */
function dailyByDay(dayAt: readonly LocalDate[], kindAt: readonly DayKind[], pauseDays: number): StreakDay[] {
  const out: StreakDay[] = [];
  const missesIn = new Map<string, number>();
  let from = 0;
  let shown = 0;
  for (let to = 0; to < dayAt.length; to++) {
    const day = dayAt[to] as LocalDate;
    const kind = kindAt[to];
    if (kind === 'missed') {
      // As seen that day: the miss waits, so the run stands as it was.
      out.push({ day, current: shown, since: dayAt[from] as LocalDate, until: addDays(day, -1) });
      const month = day.slice(0, 7);
      let inMonth = (missesIn.get(month) ?? 0) + 1;
      missesIn.set(month, inMonth);
      while (inMonth > pauseDays) {
        const leaving = kindAt[from];
        if (leaving === 'shown') shown -= 1;
        if (leaving === 'missed') {
          const m = (dayAt[from] as LocalDate).slice(0, 7);
          const left = (missesIn.get(m) as number) - 1;
          missesIn.set(m, left);
          if (m === month) inMonth = left;
        }
        from += 1;
      }
      continue;
    }
    if (kind === 'shown') shown += 1;
    out.push({ day, current: shown, since: dayAt[from] as LocalDate, until: day });
  }
  return out;
}

/** Streak lengths worth a card: a few early ones, then every so often. */
export const STREAK_MILESTONES = {
  weekly: [2, 4, 8, 12, 26, 52],
  daily: [7, 14, 30, 60, 100, 200, 365],
} as const;

export type Milestone =
  { kind: 'level'; level: number } | { kind: 'streak'; mode: Streak['mode']; length: number };

/** The cards already shown to this client, kept on their device: each is shown once, ever. */
export interface SeenMilestones {
  level: number;
  /** The longest streak mark shown, per streak type. */
  weekly: number;
  daily: number;
}

export const NOTHING_SEEN: SeenMilestones = { level: 1, weekly: 0, daily: 0 };

/**
 * The cards to show now: each level and streak mark reached and not shown before, oldest first, and
 * the record to keep afterwards. Comparing with what was shown, not with a moment ago, means an undo
 * and a retick never show a card twice, and a mark passed without a tick (overnight, after an
 * offline replay) is still shown.
 */
export function newMilestones(
  now: { points: number; streak: Streak | null },
  seen: SeenMilestones,
): { cards: Milestone[]; seen: SeenMilestones } {
  const cards: Milestone[] = [];
  const level = levelOf(now.points).level;
  for (let l = seen.level + 1; l <= level; l++) cards.push({ kind: 'level', level: l });
  const next = { ...seen, level: Math.max(seen.level, level) };
  const s = now.streak;
  if (s) {
    const family = s.mode === 'weekly' ? 'weekly' : 'daily';
    for (const length of STREAK_MILESTONES[family])
      if (length > seen[family] && s.current >= length) {
        cards.push({ kind: 'streak', mode: s.mode, length });
        next[family] = length;
      }
  }
  return { cards, seen: next };
}

/**
 * A day after one practice is ticked: `previous` is that practice's tick before (one tick per
 * practice and day; partly done can be raised to done, and done stays done).
 */
export function withTick(day: ProgressDay, previous: TickStatus | null, status: TickStatus): ProgressDay {
  if (previous === 'done' || previous === status) return day;
  return {
    ...day,
    done: day.done + (status === 'done' ? 1 : 0),
    partial: day.partial + (status === 'partial' ? 1 : 0) - (previous === 'partial' ? 1 : 0),
  };
}

/** A day after a tick's feeling is saved or edited: whether it had a note before and after. */
export function withFeedback(
  day: ProgressDay,
  before: { note: boolean } | null,
  after: { note: boolean },
): ProgressDay {
  return {
    ...day,
    feelings: day.feelings + (before === null ? 1 : 0),
    notes: day.notes + (after.note ? 1 : 0) - (before?.note ? 1 : 0),
  };
}

/** What a change adds, for the points that rise as a practice is ticked or a feeling saved. */
export function pointsGained(before: ProgressDay, after: ProgressDay): number {
  return Math.max(0, dayPoints(after) - dayPoints(before));
}
