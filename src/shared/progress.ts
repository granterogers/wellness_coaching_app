// What the client's screens show of points (DECISIONS 2026-12-17), from the rows the server gives:
// how to ask for the history, the coach's settings as stored, and today's row as it stands on this
// device (ticks, feelings and notes waiting to be sent count straight away). The rules are in ./points.
import {
  DEFAULT_SETTINGS,
  levelOf,
  streakOf,
  totalPoints,
  type GameSettings,
  type Level,
  type ProgressDay,
  type Streak,
  type StreakMode,
} from './points';
import type { QueuedWrite } from './queue';
import { addDays, type LocalDate } from './time';
import type { TodayView } from './today';

/** progress_days answers at most this many days a call. */
export const PROGRESS_RANGE_DAYS = 366;

/** The ranges to ask for, oldest first, covering every day from `from` to `to`. */
export function progressRanges(from: LocalDate, to: LocalDate): { from: LocalDate; to: LocalDate }[] {
  const ranges: { from: LocalDate; to: LocalDate }[] = [];
  for (let start = from; start <= to; start = addDays(start, PROGRESS_RANGE_DAYS)) {
    const end = addDays(start, PROGRESS_RANGE_DAYS - 1);
    ranges.push({ from: start, to: end < to ? end : to });
  }
  return ranges;
}

const MODES: readonly StreakMode[] = ['weekly', 'protected', 'daily', 'none'];

/** The coach's settings as stored (missing or unknown values fall back to the defaults). */
export function settingsFrom(
  row: {
    streak_mode?: unknown;
    weekly_target?: unknown;
    pause_days?: unknown;
  } | null,
): GameSettings {
  const mode = row?.streak_mode;
  return {
    streak: MODES.includes(mode as StreakMode) ? (mode as StreakMode) : DEFAULT_SETTINGS.streak,
    weeklyTarget: typeof row?.weekly_target === 'number' ? row.weekly_target : DEFAULT_SETTINGS.weeklyTarget,
    pauseDays: typeof row?.pause_days === 'number' ? row.pause_days : DEFAULT_SETTINGS.pauseDays,
  };
}

/**
 * Today's row as this device sees it: what's due and ticked from the Today list (waiting ticks
 * included), feelings and notes from the server's row so far plus those waiting on this device (a
 * feeling waiting to be sent counts straight away, as a waiting tick does, and so does its note,
 * written or recorded). Only a feeling on a practice ticked here counts: one without its tick is
 * never sent. When the server asks nothing of the day (logging paused by a withdrawn consent), its
 * row stands: ticks then wouldn't count.
 */
export function todayRow(
  day: LocalDate,
  view: TodayView,
  server: ProgressDay | undefined,
  queue: readonly QueuedWrite[] = [],
): ProgressDay {
  if (server?.day === day && server.due === 0 && view.cards.length > 0) return server;
  const ticked = new Set(view.cards.filter((c) => c.status !== null).map((c) => c.item.item_id));
  // One feeling per tick waits at most (enqueue folds a newer one into it).
  const waiting = queue.filter((w) => w.kind === 'feedback' && w.day === day && ticked.has(w.itemId));
  const noted = waiting.filter((w) => w.kind === 'feedback' && (w.note !== null || w.spoken === true));
  return {
    day,
    due: view.cards.length,
    done: view.cards.filter((c) => c.status === 'done').length,
    partial: view.cards.filter((c) => c.status === 'partial').length,
    feelings: (server?.day === day ? server.feelings : 0) + waiting.length,
    notes: (server?.day === day ? server.notes : 0) + noted.length,
    rest: view.rest,
  };
}

/**
 * The history once the server has accepted a feeling, before its read comes back: the feeling (and
 * its note, written or recorded) leaves the queue, so it moves into its day's row here, and the
 * points never dip for a moment and rise again. The refetch after the sync replaces it.
 */
export function withSentFeedback(days: readonly ProgressDay[], write: QueuedWrite): ProgressDay[] {
  if (write.kind !== 'feedback') return [...days];
  const noted = write.note !== null || write.spoken === true;
  return days.map((d) =>
    d.day === write.day ? { ...d, feelings: d.feelings + 1, notes: d.notes + (noted ? 1 : 0) } : d,
  );
}

export interface Progress {
  points: number;
  level: Level;
  /** Null when the coach turned the streak off. */
  streak: Streak | null;
}

/** Points, level and streak over the history, with `today` (if given) in place of the server's row. */
export function progressOf(
  history: readonly ProgressDay[],
  reflectionWeeks: readonly LocalDate[],
  startedOn: LocalDate,
  todayDate: LocalDate,
  settings: GameSettings,
  today?: ProgressDay,
): Progress {
  const days = today ? [...history.filter((d) => d.day !== today.day), today] : history;
  const points = totalPoints(days, reflectionWeeks);
  return { points, level: levelOf(points), streak: streakOf(days, startedOn, todayDate, settings) };
}

/** Which of three bodies a level card carries: a word that changes as the practice grows. */
export function levelBand(level: number): 1 | 2 | 3 {
  return level <= 3 ? 1 : level <= 6 ? 2 : 3;
}

/** The later of two days: the day the screens score as today. */
export function laterDay(a: LocalDate, b: LocalDate): LocalDate {
  return a > b ? a : b;
}

/**
 * The orbit's warmth for a level: grows with every point, full from level 10 (never a bar). Eased
 * (a square root), so the first levels, weeks apart, are the steps that show most.
 */
export function glowOf(progress: Progress): number {
  return Math.sqrt(Math.min(1, Math.max(0, (progress.level.level - 1 + progress.level.progress) / 9)));
}

/**
 * What Week says of the streak: the run as it stands, never what was missed or a longer one gone
 * (the best is on Me). Null when it's turned off.
 */
export type StreakPhrase =
  { kind: 'fresh'; weekly: boolean } | { kind: 'run'; weekly: boolean; current: number };

export function streakPhrase(streak: Streak | null): StreakPhrase | null {
  if (!streak) return null;
  const weekly = streak.mode === 'weekly';
  if (streak.current === 0) return { kind: 'fresh', weekly };
  return { kind: 'run', weekly, current: streak.current };
}
