// What's due on a day, and consistency in words (brief §8). The same rules as app.due_items and
// public.consistency in supabase/migrations/20261219000000_today.sql: the app uses this offline,
// the server answers online. cadence.test.ts and supabase/tests/020_today.sql pin one worked example
// each side, so the two can't drift apart unnoticed.
import { addDays, daysBetween, isoDayOfWeek, isoWeekStart, type LocalDate } from './time';

export const CADENCES = ['daily', 'weekdays', 'specific_days', 'times_per_week'] as const;
export type Cadence = (typeof CADENCES)[number];
export const TIMES_OF_DAY = ['morning', 'afternoon', 'evening', 'anytime'] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];

export interface ScheduleProgramme {
  id: string;
  status: 'draft' | 'active' | 'ended';
  startsOn: LocalDate;
  endsOn: LocalDate;
}

export interface ScheduleItem {
  id: string;
  programmeId: string;
  practiceId: string;
  cadence: Cadence;
  /** ISO weekdays (1 = Monday) for specific_days. */
  daysOfWeek: readonly number[] | null;
  timesPerWeek: number | null;
  timeOfDay: TimeOfDay;
  sortOrder: number;
  validFrom: LocalDate;
  /** Exclusive; null while the version is current. */
  validTo: LocalDate | null;
}

export interface Tick {
  itemId: string;
  scheduledFor: LocalDate;
}

/**
 * Everything the rules read. To agree with the server, `items` must include ended versions and
 * `ticks` must cover the whole ISO week of any day asked about (and the whole range for consistency).
 */
export interface Schedule {
  programmes: readonly ScheduleProgramme[];
  items: readonly ScheduleItem[];
  ticks: readonly Tick[];
}

function liveOn(p: ScheduleProgramme, day: LocalDate, includeEnded: boolean): boolean {
  const statusOk = p.status === 'active' || (includeEnded && p.status === 'ended');
  return statusOk && day >= p.startsOn && day <= p.endsOn;
}

function versionOn(item: ScheduleItem, day: LocalDate): boolean {
  return day >= item.validFrom && (item.validTo === null || day < item.validTo);
}

/** Versions of an item never overlap; an item of the same practice that does is another slot. */
function overlaps(a: ScheduleItem, b: ScheduleItem): boolean {
  return (b.validTo === null || a.validFrom < b.validTo) && (a.validTo === null || b.validFrom < a.validTo);
}

/** Ticks of this item and its other versions, from Monday up to (not including) `day`. */
function ticksEarlierInWeek(s: Schedule, item: ScheduleItem, day: LocalDate): number {
  const monday = isoWeekStart(day);
  const sameSlot = new Set(
    s.items
      .filter(
        (i) =>
          i.programmeId === item.programmeId &&
          i.practiceId === item.practiceId &&
          (i.id === item.id || !overlaps(i, item)),
      )
      .map((i) => i.id),
  );
  return s.ticks.filter((t) => sameSlot.has(t.itemId) && t.scheduledFor >= monday && t.scheduledFor < day)
    .length;
}

function cadenceDue(s: Schedule, item: ScheduleItem, day: LocalDate, tickedToday: boolean): boolean {
  const dow = isoDayOfWeek(day);
  switch (item.cadence) {
    case 'daily':
      return true;
    case 'weekdays':
      return dow <= 5;
    case 'specific_days':
      return (item.daysOfWeek ?? []).includes(dow);
    case 'times_per_week':
      return tickedToday || ticksEarlierInWeek(s, item, day) < (item.timesPerWeek ?? 0);
  }
}

const slotOrder = (t: TimeOfDay): number => TIMES_OF_DAY.indexOf(t);

/** Items due on `day`, morning → evening, then the coach's order. A practice ticked today stays listed. */
export function dueItems(s: Schedule, day: LocalDate, includeEnded = false): ScheduleItem[] {
  const programmes = new Map(s.programmes.map((p) => [p.id, p]));
  const tickedToday = new Set(s.ticks.filter((t) => t.scheduledFor === day).map((t) => t.itemId));
  return s.items
    .filter((item) => {
      const p = programmes.get(item.programmeId);
      return (
        p !== undefined &&
        liveOn(p, day, includeEnded) &&
        versionOn(item, day) &&
        cadenceDue(s, item, day, tickedToday.has(item.id))
      );
    })
    .sort(
      (a, b) =>
        slotOrder(a.timeOfDay) - slotOrder(b.timeOfDay) ||
        a.sortOrder - b.sortOrder ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

export interface Consistency {
  practisedDays: number;
  scheduledDays: number;
}

/**
 * Of the days `from`..`to` on which something was due (live and ended programmes) and that weren't
 * rest days, how many had at least one tick. "5 of the last 7 days", never a streak.
 */
export function consistency(
  s: Schedule,
  restDays: ReadonlySet<LocalDate>,
  from: LocalDate,
  to: LocalDate,
): Consistency {
  const span = daysBetween(from, to);
  if (span < 0 || span > 400) throw new RangeError('pick a range of 1 to 401 days');
  const tickDays = new Set(s.ticks.map((t) => t.scheduledFor));
  let practisedDays = 0;
  let scheduledDays = 0;
  for (let n = 0; n <= span; n++) {
    const day = addDays(from, n);
    if (restDays.has(day) || dueItems(s, day, true).length === 0) continue;
    scheduledDays++;
    if (tickDays.has(day)) practisedDays++;
  }
  return { practisedDays, scheduledDays };
}
