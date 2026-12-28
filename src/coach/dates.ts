/**
 * A session's day as the coach area writes it everywhere: "Wed 30 Dec", and "Sun 3 Jan 2027" with the
 * year when it isn't this year. The year is added after the same words, so a date never changes
 * shape (Intl puts a comma after the weekday only when it formats a year itself).
 */
export function sessionDay(locale: string, at: Date, withYear: boolean, timeZone?: string): string {
  const zone = timeZone === undefined ? {} : { timeZone };
  const day = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...zone,
  }).format(at);
  if (!withYear) return day;
  return `${day} ${new Intl.DateTimeFormat(locale, { year: 'numeric', ...zone }).format(at)}`;
}
