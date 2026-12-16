import {
  attentionFlags,
  compareByFlags,
  daysInactive,
  programmeDay,
  summaryFromRow,
  type ClientSummary,
  type FlagKind,
  type SummaryRow,
} from '@/shared/flags';
import type { LocalDate } from '@/shared/time';

/** Days the roster's sparklines cover (brief §10: 14-day completion and mood). */
export const SPARK_DAYS = 14;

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

export interface RosterEntry {
  id: string;
  name: string | null;
  summary: ClientSummary;
  flags: FlagKind[];
  programme: { day: number; length: number } | null;
  /** Local days since the last activity (null: none yet), for "last active". */
  idleDays: number | null;
  /** The last 14 days, oldest first; empty when the coach can't read the data. */
  spark: SparkDay[];
}

export type RosterRow = SummaryRow;

export interface Roster {
  /** Invited, active and paused clients, most urgent first. */
  current: RosterEntry[];
  /** Ended links, by name. Withdrawn invites are not clients and don't appear. */
  past: RosterEntry[];
}

function entry(row: RosterRow, now: Date): RosterEntry {
  const summary = summaryFromRow(row);
  return {
    id: row.client_id,
    name: row.full_name,
    summary,
    flags: attentionFlags(summary, now),
    programme:
      row.programme_id === null
        ? null
        : programmeDay(summary.today, summary.programmeStartsOn, summary.programmeEndsOn),
    idleDays: summary.lastActiveAt === null ? null : daysInactive(summary),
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

const byName = (a: RosterEntry, b: RosterEntry) => (a.name ?? '').localeCompare(b.name ?? '');

/** The coach's roster from the view's rows: flags worked out, sorted, past clients apart. */
export function buildRoster(rows: readonly RosterRow[], now: Date): Roster {
  const entries = rows.filter((r) => r.status !== 'withdrawn').map((r) => entry(r, now));
  return {
    current: entries
      .filter((e) => e.summary.status !== 'ended')
      .sort((a, b) => compareByFlags({ ...a, name: a.name ?? '' }, { ...b, name: b.name ?? '' })),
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
