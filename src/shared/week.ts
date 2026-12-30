// What the Week screen shows (brief §8): seven rings, a row of ticks per practice, consistency in
// words, "welcome back" after a gap, and the weekly reflection from Friday. Pure, so the screen
// only renders. Waiting writes on this device are laid over the server's answer, as on Today.
import { restView, tickView, type QueuedWrite, type TickStatus } from './queue';
import { addDays, daysBetween, isoDayOfWeek, isoWeekStart, type LocalDate } from './time';
import type { PracticeType } from './practice';

/** One row of `week_items`, as PostgREST returns it. */
export interface WeekItem {
  day: LocalDate;
  item_id: string;
  practice_id: string;
  type: PracticeType;
  title_en: string;
  title_es: string;
  time_of_day: 'morning' | 'afternoon' | 'evening' | 'anytime';
  sort_order: number;
  status: TickStatus | null;
  rest_day: boolean;
}

/** A practice on one day of the week. */
export type WeekCell =
  /** Not due that day. */
  | 'none'
  | 'done'
  | 'partial'
  /** Due, today or earlier, and not ticked. Never shown as missed: just not ticked. */
  | 'open'
  /** Due on a day still to come. */
  | 'ahead'
  /** Due, but the day was a rest day. */
  | 'rest';

export interface WeekRow {
  practiceId: string;
  type: PracticeType;
  title: string;
  /** Monday first. */
  cells: WeekCell[];
}

export interface WeekRing {
  day: LocalDate;
  /** `done`: ticked, fully or partly; `partial`: only partly (the orbit draws it half lit). */
  practices: { id: string; done: boolean; partial?: boolean }[];
  rest: boolean;
}

export interface WeekView {
  days: LocalDate[];
  /** 0–6, Monday first. */
  todayIndex: number;
  rings: WeekRing[];
  rows: WeekRow[];
  /** Ticked and due practices this week so far (rest days left out), and how many of the ticked
   * were only partly done. */
  done: number;
  due: number;
  partial: number;
  /** A write about this week is waiting on this device. */
  queued: boolean;
}

/** The seven days of the ISO week containing `today`, Monday first. */
export function weekDays(today: LocalDate): LocalDate[] {
  const monday = isoWeekStart(today);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

const rank: Record<WeekCell, number> = { none: 0, ahead: 1, open: 2, rest: 3, partial: 4, done: 5 };

/** The week from the server's rows with this device's waiting writes on top, in the client's language. */
export function weekView(
  items: readonly WeekItem[],
  queue: readonly QueuedWrite[],
  today: LocalDate,
  language: string,
  /** Rest days the server has, including days with nothing due (week_items has no row for those). */
  restDays: readonly LocalDate[] = [],
): WeekView {
  const es = language.startsWith('es');
  const days = weekDays(today);
  let queued = false;
  const rest = days.map((day) => {
    const server = restDays.includes(day) || items.some((i) => i.day === day && i.rest_day);
    const view = restView(server, queue, day);
    queued ||= view.queued;
    return view.rest;
  });
  const rings: WeekRing[] = days.map((day, d) => ({ day, practices: [], rest: rest[d] ?? false }));
  const rows = new Map<string, WeekRow>();
  let done = 0;
  let due = 0;
  let partial = 0;
  for (const item of items) {
    const d = days.indexOf(item.day);
    if (d === -1) continue;
    const view = tickView(item.status, queue, item.item_id, item.day);
    queued ||= view.queued;
    const restDay = rest[d] ?? false;
    rings[d]?.practices.push({
      id: item.item_id,
      done: view.status !== null,
      ...(view.status === 'partial' ? { partial: true } : {}),
    });
    if (!restDay && item.day <= today) {
      due++;
      if (view.status !== null) done++;
      if (view.status === 'partial') partial++;
    }
    const cell: WeekCell = view.status ?? (restDay ? 'rest' : item.day > today ? 'ahead' : 'open');
    let row = rows.get(item.practice_id);
    if (!row) {
      row = {
        practiceId: item.practice_id,
        type: item.type,
        title: es ? item.title_es : item.title_en,
        cells: days.map(() => 'none'),
      };
      rows.set(item.practice_id, row);
    }
    // Two slots of one practice on a day: show the better of the two.
    if (rank[cell] > rank[row.cells[d] ?? 'none']) row.cells[d] = cell;
  }
  return {
    days,
    todayIndex: days.indexOf(today),
    rings,
    rows: [...rows.values()],
    done,
    due,
    partial,
    queued,
  };
}

/** "82% this month", rounded down so it never claims more than was done. Null with nothing due. */
export function percentOf(practised: number | null, scheduled: number | null): number | null {
  if (practised === null || scheduled === null || scheduled === 0) return null;
  return Math.floor((practised / scheduled) * 100);
}

/** Practice days missed in a row (rest days and days with nothing due don't count) before "Welcome back". */
export const GAP_DAYS = 3;

/**
 * "Welcome back. Today's practice is ready." when the client has missed GAP_DAYS or more practice
 * days since they last practised, something is due today, today isn't a rest day, and they haven't
 * practised yet today. Never for someone who hasn't practised at all (a first week, not a gap), and
 * never for keeping to a sparse schedule (Monday after a Friday on a Mon/Wed/Fri plan).
 */
export function welcomeBack({
  missedDays,
  dueToday,
  restToday,
  practisedToday,
}: {
  /** Practice days since the last one practised; null when nothing was ever practised. */
  missedDays: number | null;
  dueToday: boolean;
  restToday: boolean;
  practisedToday: boolean;
}): boolean {
  if (missedDays === null || !dueToday || restToday || practisedToday) return false;
  return missedDays >= GAP_DAYS;
}

/** The days between the last practice and today that need checking, or null when too few to matter. */
export function gapToCheck(
  lastPractised: LocalDate | null,
  today: LocalDate,
): { from: LocalDate; to: LocalDate } | null {
  if (lastPractised === null || daysBetween(lastPractised, today) <= GAP_DAYS) return null;
  const to = addDays(today, -1);
  const from = addDays(lastPractised, 1);
  // consistency takes at most 91 days; anything longer is a gap whatever lies before.
  return { from: daysBetween(from, to) > 90 ? addDays(to, -90) : from, to };
}

/** The weekly reflection opens on Friday (brief §8) and stays open to the end of the week. */
export function reflectionOpen(today: LocalDate): boolean {
  return isoDayOfWeek(today) >= 5;
}

export interface Reflection {
  mood: number | null;
  text: string | null;
}

/**
 * This week's reflection: a waiting one on this device, else the server's. A waiting write of
 * check-in answers only leaves the reflection as it is, but still counts as waiting.
 */
export function reflectionView(
  server: Reflection | null,
  queue: readonly QueuedWrite[],
  weekStart: LocalDate,
): Reflection & { saved: boolean; queued: boolean } {
  // undefined: no waiting write changes the reflection; null: one removes it.
  let latest: Reflection | null | undefined;
  let queued = false;
  for (const w of queue)
    if (w.kind === 'reflection' && w.day === weekStart) {
      queued = true;
      if (!w.answersOnly) latest = w.mood === null && w.text === null ? null : { mood: w.mood, text: w.text };
    }
  const shown = latest === undefined ? server : latest;
  return {
    mood: shown?.mood ?? null,
    text: shown?.text ?? null,
    saved: shown !== null,
    queued,
  };
}

/** Puts a write the server just accepted into the cached week, so nothing flips back meanwhile. */
export function applyWeekSent<
  T extends {
    items: readonly WeekItem[];
    weekStart: LocalDate;
    reflection: Reflection | null;
    restDays?: readonly LocalDate[];
  },
>(data: T, write: QueuedWrite): T {
  switch (write.kind) {
    case 'reflection':
      // Answers only (DECISIONS 2026-12-30) leave the reflection as it was; a mood and words both
      // emptied leave none.
      return write.day === data.weekStart && !write.answersOnly
        ? {
            ...data,
            reflection:
              write.mood === null && write.text === null ? null : { mood: write.mood, text: write.text },
          }
        : data;
    case 'feedback':
    case 'message':
      return data;
    case 'tick':
    case 'untick':
    case 'rest':
    case 'unrest': {
      const items = data.items.map((item): WeekItem => {
        if (item.day !== write.day) return item;
        if (write.kind === 'rest' || write.kind === 'unrest')
          return { ...item, rest_day: write.kind === 'rest' };
        if (item.item_id !== write.itemId) return item;
        if (write.kind === 'untick') return { ...item, status: null };
        return { ...item, status: item.status === 'done' ? 'done' : write.status };
      });
      if (data.restDays && (write.kind === 'rest' || write.kind === 'unrest')) {
        const others = data.restDays.filter((d) => d !== write.day);
        return { ...data, items, restDays: write.kind === 'rest' ? [...others, write.day] : others };
      }
      return { ...data, items };
    }
  }
}
