// What Today shows (brief §8), from the server's answer and the writes still waiting on this
// device. Pure, so the screen only renders.
import { restView, tickView, type QueuedWrite, type TickStatus } from './queue';
import { daysBetween, type LocalDate } from './time';
import type { PracticeType } from './practice';

export type Greeting = 'morning' | 'afternoon' | 'evening';

/**
 * The greeting for a local hour (0–23), in the client's language. Each language keeps its own
 * hours: Spanish says "buenas tardes" until nine and "buenas noches" only after (DECISIONS
 * 2026-12-28); English says "good evening" from six.
 */
export function greeting(hour: number, language = 'en'): Greeting {
  const evening = language.toLowerCase().startsWith('es') ? 21 : 18;
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < evening) return 'afternoon';
  return 'evening';
}

/** The first word of a full name, for "Good morning, Ana". Empty when there is none. */
export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? '').trim().split(/\s+/u)[0] ?? '';
}

export interface ProgrammeDates {
  starts_on: string;
  ends_on: string;
}

/**
 * `DAY 23 OF 90`: the day of the programme that today falls in, and its length. With more than
 * one live programme, the one that started first. Null on a day outside every programme.
 */
export function programmeDay(
  programmes: readonly ProgrammeDates[],
  today: LocalDate,
): { day: number; total: number } | null {
  const running = programmes
    .filter((p) => p.starts_on <= today && today <= p.ends_on)
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  const first = running[0];
  if (!first) return null;
  const start = first.starts_on as LocalDate;
  return { day: daysBetween(start, today) + 1, total: daysBetween(start, first.ends_on as LocalDate) + 1 };
}

/** One row of `todays_items`, as PostgREST returns it. */
export interface TodayItem {
  item_id: string;
  practice_id: string;
  type: PracticeType;
  title_en: string;
  title_es: string;
  instructions_en: string | null;
  instructions_es: string | null;
  duration_min: number | null;
  media_url: string | null;
  time_of_day: 'morning' | 'afternoon' | 'evening' | 'anytime';
  status: TickStatus | null;
  rest_day: boolean;
}

export interface TodayCard {
  item: TodayItem;
  title: string;
  instructions: string | null;
  status: TickStatus | null;
  /** A write for it is waiting on this device. */
  queued: boolean;
}

export interface TodayView {
  cards: TodayCard[];
  rest: boolean;
  restQueued: boolean;
  done: number;
}

/** The server's list with this device's waiting writes on top, in the client's language. */
export function todayView(
  items: readonly TodayItem[],
  queue: readonly QueuedWrite[],
  day: LocalDate,
  language: string,
): TodayView {
  const es = language.startsWith('es');
  const cards = items.map((item) => {
    const view = tickView(item.status, queue, item.item_id, day);
    return {
      item,
      title: es ? item.title_es : item.title_en,
      instructions: es ? item.instructions_es : item.instructions_en,
      status: view.status,
      queued: view.queued,
    };
  });
  const rest = restView(items[0]?.rest_day ?? false, queue, day);
  return {
    cards,
    rest: rest.rest,
    restQueued: rest.queued,
    done: cards.filter((c) => c.status !== null).length,
  };
}

/** The local hour of an instant in a time zone. */
export function localHour(instant: Date, timeZone: string): number {
  const hour = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(
    instant,
  );
  return Number(hour) % 24;
}

/**
 * The write that undoes `write` (the 5 s undo snackbar), given the tick before it and the client's
 * time zone. Null when it
 * can't be undone: a tick that raised partial to done can't go back, as done stays done on the
 * server too.
 */
export function undoOf(
  write: QueuedWrite,
  before: TickStatus | null,
  id: string,
  now: Date,
  timeZone: string,
): QueuedWrite | null {
  switch (write.kind) {
    case 'tick':
      return before === null ? { kind: 'untick', id, itemId: write.itemId, day: write.day } : null;
    case 'untick':
      return before === null
        ? null
        : {
            kind: 'tick',
            id,
            itemId: write.itemId,
            day: write.day,
            tz: timeZone,
            status: before,
            completedAt: now.toISOString(),
          };
    case 'rest':
      return { kind: 'unrest', id, day: write.day };
    case 'unrest':
      return { kind: 'rest', id, day: write.day };
    case 'feedback':
    case 'reflection':
    case 'message':
      return null;
  }
}

/**
 * Puts a write the server just accepted into the cached server answer, so the screen keeps showing
 * it while the refetch runs (it leaves the queue first). Writes for another day change nothing.
 * Done stays done, as on the server.
 */
export function applySent<T extends { day: LocalDate; items: readonly TodayItem[] }>(
  data: T,
  write: QueuedWrite,
): T {
  if (write.kind === 'message' || write.day !== data.day) return data;
  const items = data.items.map((item): TodayItem => {
    switch (write.kind) {
      case 'tick':
        return item.item_id === write.itemId
          ? { ...item, status: item.status === 'done' ? 'done' : write.status }
          : item;
      case 'untick':
        return item.item_id === write.itemId ? { ...item, status: null } : item;
      case 'rest':
        return { ...item, rest_day: true };
      case 'unrest':
        return { ...item, rest_day: false };
      case 'feedback':
      case 'reflection':
        return item;
    }
  });
  return { ...data, items };
}
