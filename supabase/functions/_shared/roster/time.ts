// Copied from src/shared/time.ts by scripts/sync-function-copies.ts: change that file, then run the script.
// A unit test (scripts/checks/function-copies.test.ts) fails while the two differ.
/**
 * Calendar-date helpers. A "local date" is a plain `YYYY-MM-DD` string in a client's
 * IANA time zone. Weeks are ISO weeks (Monday start). Pure functions only.
 */

export type LocalDate = string & { readonly __brand: 'LocalDate' };

const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLocalDate(value: string): value is LocalDate {
  const m = LOCAL_DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function asLocalDate(value: string): LocalDate {
  if (!isLocalDate(value)) throw new RangeError(`Invalid local date: ${value}`);
  return value;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

/** The calendar date of `instant` as seen in `timeZone`. Throws on an unknown zone. */
export function localDateIn(instant: Date, timeZone: string): LocalDate {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return asLocalDate(`${get('year')}-${get('month')}-${get('day')}`);
}

function toUtcMidnight(date: LocalDate): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUtcMidnight(dt: Date): LocalDate {
  return asLocalDate(dt.toISOString().slice(0, 10));
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const dt = toUtcMidnight(date);
  dt.setUTCDate(dt.getUTCDate() + days);
  return fromUtcMidnight(dt);
}

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetween(a: LocalDate, b: LocalDate): number {
  return Math.round((toUtcMidnight(b).getTime() - toUtcMidnight(a).getTime()) / 86_400_000);
}

/** ISO day of week: 1 = Monday … 7 = Sunday. */
export function isoDayOfWeek(date: LocalDate): number {
  const day = toUtcMidnight(date).getUTCDay();
  return day === 0 ? 7 : day;
}

/** The Monday that starts the ISO week containing `date`. */
export function isoWeekStart(date: LocalDate): LocalDate {
  return addDays(date, 1 - isoDayOfWeek(date));
}
