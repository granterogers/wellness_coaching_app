import {
  attentionFlags,
  compareByFlags,
  summaryFromRow,
  type ClientSummary,
  type FlagKind,
  type SummaryRow,
} from './flags';
import { daysBetween, localDateIn, type LocalDate } from './time';

/** Days the roster's sparklines cover (brief §10: 14-day completion and mood). */
export const SPARK_DAYS = 14;
/** How far back coach_client_summary looks for activity (its 28 days). */
export const ACTIVITY_WINDOW_DAYS = 28;

export interface SparkDay {
  day: LocalDate;
  due: number;
  done: number;
  rest: boolean;
  /** The day's average feeling (1–5), or null when none was given. */
  mood: number | null;
  moodSum: number;
  moodCount: number;
}

export type ProgrammeState =
  | { phase: 'upcoming'; startsIn: number }
  | { phase: 'running'; day: number; length: number }
  | { phase: 'finished' };

export type LastActive =
  | { kind: 'days'; days: number }
  /** Nothing yet, and coaching started within the window. */
  | { kind: 'never' }
  /** Nothing within the window, which the coaching is older than: not "never". */
  | { kind: 'beyond' };

export interface RosterEntry {
  id: string;
  name: string | null;
  summary: ClientSummary;
  flags: FlagKind[];
  programme: ProgrammeState | null;
  /** Null when there is nothing the coach may see (an invite, consent withdrawn). */
  lastActive: LastActive | null;
  /** The last 14 days, oldest first; empty when the coach can't read the data. */
  spark: SparkDay[];
  /** Their profile photo's path, or null for their initial. */
  photoPath: string | null;
}

export type RosterRow = SummaryRow;

export interface Roster {
  /** Invited, active and paused clients being coached, most urgent first. */
  current: RosterEntry[];
  /** App members (open links, not coached), most urgent first (only a voice note flags them). */
  members: RosterEntry[];
  /** Ended links, by name. Withdrawn invites are not clients and don't appear. */
  past: RosterEntry[];
}

/** The programme's place today: not started, day N of its length, or past its end. */
export function programmeState(s: ClientSummary): ProgrammeState | null {
  if (s.programmeId === null || s.programmeStartsOn === null || s.programmeEndsOn === null) return null;
  if (s.today < s.programmeStartsOn)
    return { phase: 'upcoming', startsIn: daysBetween(s.today, s.programmeStartsOn) };
  if (s.today > s.programmeEndsOn) return { phase: 'finished' };
  return {
    phase: 'running',
    day: daysBetween(s.programmeStartsOn, s.today) + 1,
    length: daysBetween(s.programmeStartsOn, s.programmeEndsOn) + 1,
  };
}

/** When the client was last active, in their local days, as far as the window shows. */
export function lastActive(s: ClientSummary): LastActive | null {
  if (!s.seesLogs || s.status === 'invited' || s.status === 'withdrawn') return null;
  if (s.lastActiveAt !== null) {
    // A device clock a little ahead can stamp activity just after the client's midnight.
    const days = daysBetween(localDateIn(new Date(s.lastActiveAt), s.timeZone), s.today);
    return { kind: 'days', days: Math.max(0, days) };
  }
  const coachedFor = s.startedOn === null ? 0 : daysBetween(s.startedOn, s.today);
  return coachedFor > ACTIVITY_WINDOW_DAYS ? { kind: 'beyond' } : { kind: 'never' };
}

function entry(row: RosterRow, now: Date): RosterEntry {
  const summary = summaryFromRow(row);
  return {
    id: row.client_id,
    name: row.full_name,
    summary,
    flags: attentionFlags(summary, now),
    programme: programmeState(summary),
    lastActive: lastActive(summary),
    photoPath: row.avatar_path ?? null,
    spark: summary.days.slice(-SPARK_DAYS).map((d) => ({
      day: d.day,
      due: d.due,
      done: Math.min(d.done, d.due),
      rest: d.rest,
      mood: d.moodCount > 0 ? d.moodSum / d.moodCount : null,
      moodSum: d.moodSum,
      moodCount: d.moodCount,
    })),
  };
}

/**
 * The coach's roster from the view's rows: flags worked out, sorted (most urgent flag, then more
 * flags, then name in the UI's language, then id, so live refetches never shuffle equal rows),
 * app members and past clients apart.
 */
export function buildRoster(rows: readonly RosterRow[], now: Date, locale = 'en'): Roster {
  const collator = new Intl.Collator(locale);
  const byName = (a: RosterEntry, b: RosterEntry) =>
    collator.compare(a.name ?? '', b.name ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const entries = rows.filter((r) => r.status !== 'withdrawn').map((r) => entry(r, now));
  const urgent = (a: RosterEntry, b: RosterEntry) =>
    compareByFlags({ flags: a.flags, name: '' }, { flags: b.flags, name: '' }) || byName(a, b);
  const open = entries.filter((e) => e.summary.status !== 'ended');
  return {
    current: open.filter((e) => e.summary.member !== true).sort(urgent),
    members: open.filter((e) => e.summary.member === true).sort(urgent),
    past: entries.filter((e) => e.summary.status === 'ended').sort(byName),
  };
}

/**
 * Practices done and due over the sparkline's days (rest days left out), and the average of the
 * feelings given (each feeling counts once, however many fell on a day).
 */
export function sparkTotals(spark: readonly SparkDay[]): { done: number; due: number; mood: number | null } {
  let done = 0;
  let due = 0;
  let moodSum = 0;
  let moodCount = 0;
  for (const d of spark) {
    if (!d.rest) {
      done += d.done;
      due += d.due;
    }
    moodSum += d.moodSum;
    moodCount += d.moodCount;
  }
  return { done, due, mood: moodCount === 0 ? null : moodSum / moodCount };
}
