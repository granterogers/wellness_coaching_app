import type { Cadence, ScheduleItem, ScheduleProgramme, TimeOfDay } from './cadence';
import { charLength, TITLE_MAX } from './library';
import { addDays, isLocalDate, localDateIn, type LocalDate } from './time';

/**
 * The coach's programme editor (brief §10): which versions of a programme's items the editor
 * shows, what a started item is, where a new item starts, how an item and a programme's details are
 * checked before they are sent (the same rules as the tables' checks and guards), and how a move
 * reorders the list. Supabase migrations 20261217000000_programmes.sql and
 * 20261231000000_programme_rpcs.sql hold the rules the database enforces.
 */

/** A programme lasts at most this many days past its start (the table's check). */
export const PROGRAMME_MAX_DAYS = 366;

/**
 * "Today" for the database's locks: the latest date anywhere on earth (UTC+14), because a tick is
 * accepted for any day that has started in some zone. `app.latest_today()` on the server.
 */
export function latestToday(now: Date): LocalDate {
  return localDateIn(now, 'Etc/GMT-14');
}

/** Started: in a programme the client can see, from a day that has begun somewhere. */
export function isStarted(
  item: Pick<ScheduleItem, 'validFrom'>,
  programme: Pick<ScheduleProgramme, 'status'>,
  latest: LocalDate,
): boolean {
  return programme.status !== 'draft' && item.validFrom <= latest;
}

/**
 * The versions the editor shows, in the client's order: in a draft every item; otherwise the ones
 * still running after today (a version that stops after today was changed or taken out today, and
 * its successor, if any, is shown instead).
 */
export function editorItems<
  T extends Pick<ScheduleItem, 'id' | 'programmeId' | 'sortOrder' | 'validFrom' | 'validTo'>,
>(items: readonly T[], programme: Pick<ScheduleProgramme, 'id' | 'status'>, latest: LocalDate): T[] {
  const after = addDays(latest, 1);
  return items
    .filter(
      (i) =>
        i.programmeId === programme.id &&
        (programme.status === 'draft' || i.validTo === null || i.validTo > after),
    )
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder || a.validFrom.localeCompare(b.validFrom) || a.id.localeCompare(b.id),
    );
}

/**
 * The first day of an item added now: a draft's start; in a live programme the client's today, or
 * its start if that is later. Null when the programme is over for the client, or has ended.
 */
export function newItemFrom(
  programme: Pick<ScheduleProgramme, 'status' | 'startsOn' | 'endsOn'>,
  clientToday: LocalDate,
): LocalDate | null {
  if (programme.status === 'ended') return null;
  if (programme.status === 'draft') return programme.startsOn;
  const from = clientToday > programme.startsOn ? clientToday : programme.startsOn;
  return from > programme.endsOn ? null : from;
}

/** What the item form edits. Days and times a week are kept while another cadence is chosen. */
export type ItemDraft = {
  practiceId: string;
  cadence: Cadence;
  /** ISO weekdays, 1 = Monday. */
  days: readonly number[];
  timesPerWeek: number;
  timeOfDay: TimeOfDay;
};

/** The columns an item save writes. */
export type ItemRow = {
  practice_id: string;
  cadence: Cadence;
  days_of_week: number[] | null;
  times_per_week: number | null;
  time_of_day: TimeOfDay;
};

export type ItemError = 'practice' | 'days' | 'times';

export function emptyItem(): ItemDraft {
  return { practiceId: '', cadence: 'daily', days: [], timesPerWeek: 3, timeOfDay: 'anytime' };
}

export function itemDraftOf(
  item: Pick<ScheduleItem, 'practiceId' | 'cadence' | 'daysOfWeek' | 'timesPerWeek' | 'timeOfDay'>,
): ItemDraft {
  return {
    practiceId: item.practiceId,
    cadence: item.cadence,
    days: item.daysOfWeek ?? [],
    timesPerWeek: item.timesPerWeek ?? 3,
    timeOfDay: item.timeOfDay,
  };
}

/** What is wrong with the draft, field by field; empty when it can be sent. */
export function checkItem(d: ItemDraft): Partial<Record<'practice' | 'days' | 'times', ItemError>> {
  const errors: Partial<Record<'practice' | 'days' | 'times', ItemError>> = {};
  if (d.practiceId === '') errors.practice = 'practice';
  if (d.cadence === 'specific_days' && !d.days.some((n) => Number.isInteger(n) && n >= 1 && n <= 7))
    errors.days = 'days';
  if (
    d.cadence === 'times_per_week' &&
    !(Number.isInteger(d.timesPerWeek) && d.timesPerWeek >= 1 && d.timesPerWeek <= 7)
  )
    errors.times = 'times';
  return errors;
}

/** The row for a valid draft: days only for specific days (sorted, once each), times only per week. */
export function itemRowOf(d: ItemDraft): ItemRow {
  return {
    practice_id: d.practiceId,
    cadence: d.cadence,
    days_of_week:
      d.cadence === 'specific_days'
        ? [...new Set(d.days.filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))].sort((a, b) => a - b)
        : null,
    times_per_week: d.cadence === 'times_per_week' ? d.timesPerWeek : null,
    time_of_day: d.timeOfDay,
  };
}

/** Whether two drafts would save the same row (fields the cadence doesn't use don't count). */
export function sameItem(a: ItemDraft, b: ItemDraft): boolean {
  return JSON.stringify(itemRowOf(a)) === JSON.stringify(itemRowOf(b));
}

/**
 * Moves the item at `from` to `to` and numbers the list 0, 1, 2…; returns the new order and only
 * the rows whose number changes (each is one update).
 */
export function reorder<T extends { id: string; sortOrder: number }>(
  list: readonly T[],
  from: number,
  to: number,
): { order: T[]; updates: { id: string; sortOrder: number }[] } {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to)
    return { order: [...list], updates: [] };
  const order = [...list];
  const [moved] = order.splice(from, 1) as [T];
  order.splice(to, 0, moved);
  const updates = order.flatMap((item, i) => (item.sortOrder === i ? [] : [{ id: item.id, sortOrder: i }]));
  return { order, updates };
}

/** The sort order for an item added at the end. */
export function nextSortOrder(list: readonly { sortOrder: number }[]): number {
  return list.reduce((max, i) => Math.max(max, i.sortOrder + 1), 0);
}

/**
 * Where a new programme starts unless the coach says otherwise: the day after the live one ends, so
 * the next follows on without overlapping it; the client's today when there is no live one, or when
 * that day has already passed (a programme is never backdated).
 */
export function nextProgrammeStart(
  live: Pick<ScheduleProgramme, 'endsOn'> | null | undefined,
  clientToday: LocalDate,
): LocalDate {
  if (!live) return clientToday;
  const after = addDays(live.endsOn, 1);
  return after > clientToday ? after : clientToday;
}

/** What the programme's details form edits. */
export type ProgrammeDraft = { title: string; startsOn: string; endsOn: string };
export type ProgrammeField = 'title' | 'startsOn' | 'endsOn';
export type ProgrammeError =
  'required' | 'tooLong' | 'date' | 'beforeStart' | 'tooLongSpan' | 'past' | 'startPast';

/**
 * What is wrong with the details. A live programme can't end before today (the latest date on
 * earth); once it has started its start date stays, which the form shows by not offering it.
 */
export function checkProgramme(
  d: ProgrammeDraft,
  programme: Pick<ScheduleProgramme, 'status' | 'startsOn' | 'endsOn'> | null,
  latest: LocalDate,
  clientToday: LocalDate,
): Partial<Record<ProgrammeField, ProgrammeError>> {
  const errors: Partial<Record<ProgrammeField, ProgrammeError>> = {};
  const title = d.title.trim();
  if (title === '') errors.title = 'required';
  else if (charLength(title) > TITLE_MAX) errors.title = 'tooLong';
  const start = d.startsOn;
  const end = d.endsOn;
  if (!isLocalDate(start)) errors.startsOn = 'date';
  // A live programme's start moves only to the client's today or later (the database's rule).
  else if (programme?.status === 'active' && start !== programme.startsOn && start < clientToday)
    errors.startsOn = 'startPast';
  if (!isLocalDate(end)) errors.endsOn = 'date';
  if (isLocalDate(start) && isLocalDate(end)) {
    if (end < start) errors.endsOn = 'beforeStart';
    else if (end > addDays(start, PROGRAMME_MAX_DAYS)) errors.endsOn = 'tooLongSpan';
    // Only a new end: a live programme past its end keeps it while its title changes.
    else if (programme?.status === 'active' && end !== programme.endsOn && end < latest)
      errors.endsOn = 'past';
  }
  return errors;
}

/**
 * Why a draft can't start yet, if it can't: it has no practices, its dates are over, or it starts
 * before the client's today (a programme is never backdated). Null when it can start.
 */
export function startBlock(
  programme: Pick<ScheduleProgramme, 'startsOn' | 'endsOn'>,
  itemCount: number,
  clientToday: LocalDate,
  latest: LocalDate,
): 'empty' | 'over' | 'startPast' | null {
  if (programme.endsOn < latest) return 'over';
  if (programme.startsOn < clientToday) return 'startPast';
  if (itemCount === 0) return 'empty';
  return null;
}
