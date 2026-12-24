/**
 * Coaching sessions: wall-clock times in a time zone, which sessions are still to come, and the
 * checks on a session the coach adds by hand. Pure functions only.
 */
import { asLocalDate, daysBetween, localDateIn, type LocalDate } from './time';

export type SessionStatus = 'scheduled' | 'cancelled' | 'completed' | 'superseded';
export type SessionSource = 'manual' | 'calendly';

export interface Session {
  id: string;
  startsAt: string;
  endsAt: string;
  status: SessionStatus;
  source: SessionSource;
  meetingUrl: string | null;
  /** The session this one replaced when it was moved (a Calendly reschedule). */
  rescheduledFrom?: string | null;
}

/** A wall-clock time, `HH:MM` on a 24-hour clock. */
export type WallTime = string & { readonly __brand: 'WallTime' };

const WALL_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isWallTime(value: string): value is WallTime {
  return WALL_TIME_RE.test(value);
}

const partsCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = partsCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    partsCache.set(timeZone, f);
  }
  return f;
}

/** The date and wall-clock time of `instant` in `timeZone` (seconds dropped). Throws on an unknown zone. */
export function wallClockIn(instant: Date, timeZone: string): { date: LocalDate; time: WallTime } {
  const parts = partsFormatter(timeZone).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    date: asLocalDate(`${get('year')}-${get('month')}-${get('day')}`),
    time: `${get('hour')}:${get('minute')}` as WallTime,
  };
}

/** How far `timeZone` is ahead of UTC at `instant`, in milliseconds (whole minutes). */
export function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = partsFormatter(timeZone).formatToParts(instant);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  const whole = Math.floor(instant.getTime() / 1000) * 1000;
  return asUtc - whole;
}

/**
 * The instant when clocks in `timeZone` show `time` on `date`. A time the clocks skip (the hour
 * they go forward) lands as far past the gap as it was into it (01:30 on the UK's spring morning
 * is 02:30 BST); a time they show twice (the hour they go back) is the first of the two.
 */
export function instantIn(date: LocalDate, time: WallTime, timeZone: string): Date {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // The offsets either side of the wall time cover both sides of any change near it.
  const before = zoneOffsetMs(new Date(wall - 86_400_000), timeZone);
  const after = zoneOffsetMs(new Date(wall + 86_400_000), timeZone);
  const candidates = [wall - before, wall - after].filter(
    (t) => wall - zoneOffsetMs(new Date(t), timeZone) === t,
  );
  if (candidates.length > 0) return new Date(Math.min(...candidates));
  // Skipped: read it with the offset from before the change.
  return new Date(wall - before);
}

/**
 * Coming up: not yet over (one under way included), scheduled or cancelled (a cancelled one stays
 * in its place, marked, until its time has passed). Soonest first.
 */
export function upcomingSessions<T extends Session>(sessions: readonly T[], now: Date): T[] {
  return sessions
    .filter(
      (s) => (s.status === 'scheduled' || s.status === 'cancelled') && Date.parse(s.endsAt) > now.getTime(),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id));
}

/**
 * Past: everything else, latest first. A superseded booking is left out (its reschedule stands for
 * it).
 */
export function pastSessions<T extends Session>(sessions: readonly T[], now: Date): T[] {
  const upcoming = new Set(upcomingSessions(sessions, now).map((s) => s.id));
  return sessions
    .filter((s) => s.status !== 'superseded' && !upcoming.has(s.id))
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt) || a.id.localeCompare(b.id));
}

/**
 * Each client's next session from a list of scheduled ones: the soonest that isn't over yet (one
 * under way counts), by client id.
 */
export function nextSessions(
  sessions: readonly { clientId: string; startsAt: string; endsAt: string }[],
  now: Date,
): Map<string, string> {
  const next = new Map<string, string>();
  for (const s of sessions) {
    if (Date.parse(s.endsAt) <= now.getTime()) continue;
    const was = next.get(s.clientId);
    if (was === undefined || Date.parse(s.startsAt) < Date.parse(was)) next.set(s.clientId, s.startsAt);
  }
  return next;
}

/** A session that has started, is still scheduled and could be marked completed. */
export function awaitsCompletion(s: Session, now: Date): boolean {
  return s.status === 'scheduled' && Date.parse(s.startsAt) <= now.getTime();
}

/** What the coach may still change about a session by hand (the database decides; this mirrors it). */
export function editable(s: Session): boolean {
  return s.status === 'scheduled' && s.source === 'manual';
}

export const SESSION_MINUTES = { min: 5, max: 480, default: 50 } as const;
export const MEETING_URL_MAX = 2000;

export type DraftProblem = 'date' | 'time' | 'minutes' | 'url';

export interface SessionDraft {
  date: string;
  time: string;
  minutes: number;
  url: string;
}

/** The times and link of a session the coach adds or moves, or what is wrong with the draft. */
export function checkDraft(
  draft: SessionDraft,
  timeZone: string,
  /** The start already stored, when moving a session: kept exactly while the date and time are. */
  stored?: string,
):
  | { ok: true; startsAt: string; endsAt: string; meetingUrl: string | null }
  | { ok: false; problems: DraftProblem[] } {
  const problems: DraftProblem[] = [];
  let date: LocalDate | null = null;
  try {
    date = asLocalDate(draft.date);
  } catch {
    problems.push('date');
  }
  if (!isWallTime(draft.time)) problems.push('time');
  if (
    !Number.isInteger(draft.minutes) ||
    draft.minutes < SESSION_MINUTES.min ||
    draft.minutes > SESSION_MINUTES.max
  ) {
    problems.push('minutes');
  }
  const url = draft.url.trim();
  if (url !== '' && !(/^https:\/\/\S+$/.test(url) && url.length <= MEETING_URL_MAX)) problems.push('url');
  if (problems.length > 0 || date === null) return { ok: false, problems };
  // A start in an hour the clocks repeat reads back as its first instant, so one left as it was
  // keeps the instant stored.
  const was = stored === undefined ? null : wallClockIn(new Date(stored), timeZone);
  const start =
    stored !== undefined && was?.date === draft.date && was.time === draft.time
      ? new Date(stored)
      : instantIn(date, draft.time as WallTime, timeZone);
  return {
    ok: true,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + draft.minutes * 60_000).toISOString(),
    meetingUrl: url === '' ? null : url,
  };
}

/** How long until a session, for the client's countdown: calendar days in their zone, else hours or minutes. */
export type Countdown =
  | { kind: 'days'; n: number }
  | { kind: 'hours'; n: number }
  | { kind: 'minutes'; n: number }
  | { kind: 'underWay' }
  | { kind: 'over' };

/**
 * The countdown to a session: minutes (at least 1) in the last hour, hours until 12 hours away, then
 * how many calendar days away in the client's zone (tomorrow is 1); under way from its start until
 * its end; then over. Close sessions always count hours or minutes, even across midnight.
 */
/** From 12 hours away, the countdown says days. */
export const COUNTDOWN_DAYS_FROM_MINUTES = 12 * 60;

export function countdown(startsAt: string, endsAt: string, now: Date, timeZone: string): Countdown {
  const start = Date.parse(startsAt);
  if (Date.parse(endsAt) <= now.getTime()) return { kind: 'over' };
  if (start <= now.getTime()) return { kind: 'underWay' };
  const minutes = Math.ceil((start - now.getTime()) / 60_000);
  if (minutes < 60) return { kind: 'minutes', n: minutes };
  const days = daysBetween(localDateIn(now, timeZone), localDateIn(new Date(start), timeZone));
  if (minutes >= COUNTDOWN_DAYS_FROM_MINUTES && days >= 1) return { kind: 'days', n: days };
  return { kind: 'hours', n: Math.floor(minutes / 60) };
}

/**
 * The first session of a reschedule chain (following `rescheduledFrom` back through the sessions
 * given), so a moved session keeps its calendar event. Stops at a session not given, or a loop.
 */
export function originalSessionId(
  sessions: readonly Pick<Session, 'id' | 'rescheduledFrom'>[],
  id: string,
): string {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const seen = new Set([id]);
  let current = id;
  for (;;) {
    const from = byId.get(current)?.rescheduledFrom;
    if (!from || seen.has(from) || !byId.has(from)) return current;
    seen.add(from);
    current = from;
  }
}

/** A session's iCalendar UID: one form for the file and the subscription feed (6.6). */
export const sessionUid = (originalId: string) => `${originalId}@grantrogerswellness.com`;

/** A UTC time in iCalendar's basic form: 20261218T100000Z. */
const icsTime = (instant: string | Date) =>
  new Date(instant)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/** Text escaped for an iCalendar value (RFC 5545 §3.3.11): line breaks as \\n, other controls dropped. */
const icsText = (text: string) =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');

/** A content line folded at 75 octets (RFC 5545 §3.1), never inside a character. */
function fold(line: string): string {
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/**
 * One session as an iCalendar file to add to a calendar: a generic title (no health detail), the
 * joining link when there is one, and a UID from `session.id` (pass the chain's original id, from
 * `originalSessionId`), so adding a moved session again updates the same event.
 */
export function sessionIcs(
  session: Pick<Session, 'id' | 'startsAt' | 'endsAt' | 'meetingUrl'>,
  title: string,
  now: Date,
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GR Wellness//Sessions//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${sessionUid(session.id)}`,
    `DTSTAMP:${icsTime(now)}`,
    `DTSTART:${icsTime(session.startsAt)}`,
    `DTEND:${icsTime(session.endsAt)}`,
    `SUMMARY:${icsText(title)}`,
    ...(session.meetingUrl ? [`URL:${session.meetingUrl}`, `LOCATION:${icsText(session.meetingUrl)}`] : []),
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
