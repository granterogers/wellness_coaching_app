import type { TFunction } from 'i18next';
import type { ScheduleItem } from '@/shared/cadence';
import type { LocalDate } from '@/shared/time';
import { ProgrammeFailed } from './data';

/** Short weekday names, Monday first, in the UI's language. */
export function weekdayNames(locale: string): string[] {
  const f = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  // 2024-01-01 was a Monday.
  return [1, 2, 3, 4, 5, 6, 7].map((d) => f.format(new Date(Date.UTC(2024, 0, d))));
}

/** A calendar date as words ("3 Jan 2027"), read as the date it is, in no zone. */
export function dayText(locale: string, day: LocalDate): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** How often, in words: "Every day", "Weekdays", "Mon, Wed, Fri", "3 times a week". */
export function cadenceText(
  item: Pick<ScheduleItem, 'cadence' | 'daysOfWeek' | 'timesPerWeek'>,
  t: TFunction,
  locale: string,
): string {
  switch (item.cadence) {
    case 'daily':
      return t('coach.programme.cadenceText.daily');
    case 'weekdays':
      return t('coach.programme.cadenceText.weekdays');
    case 'specific_days': {
      // All seven days chosen one by one is still every day.
      if (new Set(item.daysOfWeek ?? []).size === 7) return t('coach.programme.cadenceText.daily');
      const names = weekdayNames(locale);
      return [...(item.daysOfWeek ?? [])]
        .sort((a, b) => a - b)
        .map((d) => names[d - 1] ?? '')
        .join(', ');
    }
    case 'times_per_week':
      return t('coach.programme.cadenceText.timesPerWeek', { count: item.timesPerWeek ?? 0 });
  }
}

/** A failed write, in words: no answer, or the database said no (it changed meanwhile). */
export function failureText(error: unknown, t: (key: string) => string): string | null {
  if (error === null || error === undefined) return null;
  const reason = error instanceof ProgrammeFailed ? error.reason : null;
  if (reason === 'network') return t('coach.programme.failedNetwork');
  if (reason === 'refused') return t('coach.programme.failedRefused');
  if (reason === 'auth') return t('coach.programme.failedAuth');
  return t('coach.programme.failedOther');
}
