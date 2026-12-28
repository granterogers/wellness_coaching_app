import type { TFunction } from 'i18next';

/**
 * The orbit's accessible name, as its shapes say it: practices done in full of those due, and how
 * many of the rest were done in part ("3 of 4 practices done today, 1 partly"). `ticked` counts
 * both, as the orbit's lit points do.
 */
export function orbitLabel(
  t: TFunction,
  kind: 'day' | 'week',
  ticked: number,
  partial: number,
  count: number,
): string {
  const done = ticked - partial;
  if (kind === 'day')
    return partial > 0 ? t('ui.orbitDayPartly', { done, partial, count }) : t('ui.orbitDay', { done, count });
  return partial > 0 ? t('ui.orbitWeekPartly', { done, partial, count }) : t('ui.orbitWeek', { done, count });
}
