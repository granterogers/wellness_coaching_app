// Copied from src/shared/flags.ts by scripts/sync-function-copies.ts: change that file, then run the script.
// A unit test (scripts/checks/function-copies.test.ts) fails while the two differ.
import {
  addDays,
  asLocalDate,
  daysBetween,
  isoDayOfWeek,
  isoWeekStart,
  localDateIn,
  type LocalDate,
} from './time.ts';

/**
 * Attention flags on the coach's roster (brief §7). Worked out here from the facts
 * `coach_client_summary` returns, so each rule has a unit test.
 *
 * - `consent`: health-data consent withdrawn while coaching is open (the client's data is hidden,
 *   logging paused). Not on an ended link: there is nothing left to act on.
 * - `voice`: a voice note not yet heard.
 * - `message`: a message from the client not yet read, while coaching is open (DECISIONS 2026-12-30).
 * - `inactive`: no activity (a tick, a feeling, a voice note, a rest day or a reflection) for 2 or
 *   more of the client's local days, while coaching is active with a live programme.
 * - `mood`: the 7-day mood average is more than 1.0 below the 28-day average, with at least 3
 *   feelings in the 7 days.
 * - `week`: from Wednesday, under half of what was due this ISO week (Monday to yesterday, rest
 *   days left out) has been done.
 * - `invite`: an invite not accepted after 3 days.
 * - `health`: the client updated their health information since the coach last opened it.
 *
 * Data flags (`inactive`, `mood`, `week`) need the client's data: none of them shows while the coach
 * can't read it (consent withdrawn), and `health` follows the same rule.
 */
export type FlagKind = 'consent' | 'voice' | 'message' | 'inactive' | 'mood' | 'week' | 'invite' | 'health';

/** Most urgent first: the order flags are listed in, and the roster's sort. */
export const FLAG_ORDER: readonly FlagKind[] = [
  'consent',
  'voice',
  'message',
  'inactive',
  'mood',
  'week',
  'health',
  'invite',
];

export type LinkStatus = 'invited' | 'active' | 'paused' | 'ended' | 'withdrawn';

/** One of the last 28 local days: practices due and done, a rest day, and how it felt. */
export interface SummaryDay {
  day: LocalDate;
  due: number;
  done: number;
  rest: boolean;
  /** Sum and count of the feelings given for that day's ticks. */
  moodSum: number;
  moodCount: number;
}

export interface ClientSummary {
  status: LinkStatus;
  /** When the (latest) invite went out. */
  invitedAt: string;
  /** The client's local date now, in their profile's zone. */
  today: LocalDate;
  timeZone: string;
  /** The client's active programme, if any, and its dates (it may not have started, or be past them). */
  programmeId: string | null;
  programmeStartsOn: LocalDate | null;
  programmeEndsOn: LocalDate | null;
  /** When coaching started (the first sign-in), as a local date. */
  startedOn: LocalDate | null;
  healthConsent: boolean;
  /** Whether the coach can read the client's health data (consent given, link open or its window). */
  seesLogs: boolean;
  lastActiveAt: string | null;
  /** The last 28 local days, oldest first, ending today. */
  days: readonly SummaryDay[];
  unheardVoiceNotes: number;
  /** The client's messages not yet read (only carried when there are some). */
  unreadMessages?: number;
  healthUpdated: boolean;
  /** An app member: keeps the app after coaching, listed apart (DECISIONS 2026-12-24). */
  member?: boolean;
}

export const INACTIVE_DAYS = 2;
export const INVITE_STALE_DAYS = 3;
export const MOOD_DROP = 1;
export const MOOD_MIN_POINTS = 3;
export const WEEK_MIN_SHARE = 0.5;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Mean feeling over the days in [from, to], with how many feelings it is made of. */
export function moodAverage(days: readonly SummaryDay[], from: LocalDate, to: LocalDate) {
  let sum = 0;
  let count = 0;
  for (const d of days) {
    if (d.day < from || d.day > to) continue;
    sum += d.moodSum;
    count += d.moodCount;
  }
  return { average: count === 0 ? null : sum / count, count };
}

/** Done and due in this ISO week up to yesterday, rest days left out. */
export function weekSoFar(days: readonly SummaryDay[], today: LocalDate) {
  const monday = isoWeekStart(today);
  let due = 0;
  let done = 0;
  for (const d of days) {
    if (d.day < monday || d.day >= today || d.rest) continue;
    due += d.due;
    done += Math.min(d.done, d.due);
  }
  return { due, done };
}

/** The local days since the client last did anything (since coaching started if never). */
export function daysInactive(s: ClientSummary): number | null {
  const last = s.lastActiveAt ? localDateIn(new Date(s.lastActiveAt), s.timeZone) : s.startedOn;
  return last === null ? null : daysBetween(last, s.today);
}

/** Whether the active programme runs today: something can be due. */
export function programmeLive(s: ClientSummary): boolean {
  return (
    s.programmeId !== null &&
    s.programmeStartsOn !== null &&
    s.programmeEndsOn !== null &&
    s.programmeStartsOn <= s.today &&
    s.today <= s.programmeEndsOn
  );
}

export function attentionFlags(s: ClientSummary, now: Date): FlagKind[] {
  // Only while coaching is open: an ended thread is read-only, so its unread messages can't be read.
  const unread =
    (s.unreadMessages ?? 0) > 0 && (s.status === 'invited' || s.status === 'active' || s.status === 'paused');
  // An app member isn't being coached: only a voice note waiting to be heard, or a message waiting
  // to be read, asks for the coach.
  if (s.member === true && (s.status === 'active' || s.status === 'paused'))
    return FLAG_ORDER.filter(
      (f) => (f === 'voice' && s.unheardVoiceNotes > 0) || (f === 'message' && unread),
    );
  const flags = new Set<FlagKind>();
  const open = s.status === 'active' || s.status === 'paused';
  const coached = open || s.status === 'ended';
  if (open && !s.healthConsent) flags.add('consent');
  if (s.unheardVoiceNotes > 0) flags.add('voice');
  if (unread) flags.add('message');
  if (s.status === 'invited' && now.getTime() - new Date(s.invitedAt).getTime() >= INVITE_STALE_DAYS * DAY_MS)
    flags.add('invite');
  if (coached && s.seesLogs && s.healthUpdated) flags.add('health');
  if (s.status === 'active' && s.seesLogs) {
    const idle = daysInactive(s);
    if (programmeLive(s) && idle !== null && idle >= INACTIVE_DAYS) flags.add('inactive');
    const week = moodAverage(s.days, addDays(s.today, -6), s.today);
    const month = moodAverage(s.days, addDays(s.today, -27), s.today);
    if (
      week.average !== null &&
      month.average !== null &&
      week.count >= MOOD_MIN_POINTS &&
      week.average < month.average - MOOD_DROP
    )
      flags.add('mood');
    const soFar = weekSoFar(s.days, s.today);
    if (isoDayOfWeek(s.today) >= 3 && soFar.due > 0 && soFar.done / soFar.due < WEEK_MIN_SHARE)
      flags.add('week');
  }
  return FLAG_ORDER.filter((f) => flags.has(f));
}

/**
 * The roster's order: the most urgent flag first, then more flags, then by name. Clients with no
 * flag follow, by name.
 */
export function compareByFlags(
  a: { flags: readonly FlagKind[]; name: string },
  b: { flags: readonly FlagKind[]; name: string },
): number {
  const rank = (flags: readonly FlagKind[]) => {
    const first = flags[0];
    return first === undefined ? FLAG_ORDER.length : FLAG_ORDER.indexOf(first);
  };
  return rank(a.flags) - rank(b.flags) || b.flags.length - a.flags.length || a.name.localeCompare(b.name);
}

/** Programme day and length, as the roster shows it ("D23/90"), or null without a live programme. */
export function programmeDay(today: LocalDate, startsOn: LocalDate | null, endsOn: LocalDate | null) {
  if (startsOn === null || endsOn === null) return null;
  const length = daysBetween(startsOn, endsOn) + 1;
  const day = daysBetween(startsOn, today) + 1;
  return { day: Math.min(Math.max(day, 0), length), length };
}

/** A row of the `coach_client_summary` view, as PostgREST returns it. */
export interface SummaryRow {
  client_id: string;
  full_name: string | null;
  timezone: string;
  status: LinkStatus;
  invited_at: string;
  started_on: string | null;
  today: string;
  programme_id: string | null;
  programme_starts_on: string | null;
  programme_ends_on: string | null;
  health_consent: boolean;
  sees_logs: boolean;
  last_active_at: string | null;
  days: { day: string; due: number; done: number; rest: boolean; mood_sum: number; mood_count: number }[];
  unheard_voice_notes: number;
  /** The client's messages not yet read, in this link (DECISIONS 2026-12-30). */
  unread_messages?: number;
  /** Null for anyone but the coach (it is the coach's own review state). */
  health_updated: boolean | null;
  /** When the client became an app member (their local date), or null while coached. */
  member_since?: string | null;
  /** Their profile photo's path, or null for their initial (never for a withdrawn invite). */
  avatar_path?: string | null;
}

/** The facts the flags need, from a view row. */
export function summaryFromRow(row: SummaryRow): ClientSummary {
  return {
    status: row.status,
    invitedAt: row.invited_at,
    today: asLocalDate(row.today),
    timeZone: row.timezone,
    programmeId: row.programme_id,
    programmeStartsOn: row.programme_starts_on === null ? null : asLocalDate(row.programme_starts_on),
    programmeEndsOn: row.programme_ends_on === null ? null : asLocalDate(row.programme_ends_on),
    startedOn: row.started_on === null ? null : asLocalDate(row.started_on),
    healthConsent: row.health_consent,
    seesLogs: row.sees_logs,
    lastActiveAt: row.last_active_at,
    days: row.days.map((d) => ({
      day: asLocalDate(d.day),
      due: d.due,
      done: d.done,
      rest: d.rest,
      moodSum: d.mood_sum,
      moodCount: d.mood_count,
    })),
    unheardVoiceNotes: row.unheard_voice_notes,
    // Only carried when some wait, so a summary without any is as it always was.
    ...(row.unread_messages != null && row.unread_messages > 0 && { unreadMessages: row.unread_messages }),
    healthUpdated: row.health_updated === true,
    // Only members carry the field, so a coached client's summary is as it always was.
    ...(row.member_since != null && { member: true }),
  };
}
