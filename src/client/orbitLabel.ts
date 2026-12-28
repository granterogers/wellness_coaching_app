import type { TFunction } from 'i18next';

/**
 * The orbit's accessible name, as its shapes say it: practices done in full of those due, and how
 * many of the rest were done in part ("3 of 4 practices done today and 1 partly done"). `ticked`
 * counts both, as the orbit's lit points do. The part done in part agrees with its own number
 * ("y 1 hecha en parte", "y 2 hechas en parte"), so it is a sentence of its own around the first.
 */
export function orbitLabel(
  t: TFunction,
  kind: 'day' | 'week',
  ticked: number,
  partial: number,
  count: number,
): string {
  const done = ticked - partial;
  const text = kind === 'day' ? t('ui.orbitDay', { done, count }) : t('ui.orbitWeek', { done, count });
  return partial > 0 ? t('ui.orbitAndPartly', { text, count: partial }) : text;
}
