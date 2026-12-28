import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { cadenceText } from './format';

const t = ((key: string) => key) as unknown as TFunction;

describe('cadenceText', () => {
  it('names the chosen days, Monday first', () => {
    expect(
      cadenceText({ cadence: 'specific_days', daysOfWeek: [5, 1, 3], timesPerWeek: null }, t, 'en-GB'),
    ).toBe('Mon, Wed, Fri');
  });

  it('all seven days chosen one by one reads as every day', () => {
    expect(
      cadenceText(
        { cadence: 'specific_days', daysOfWeek: [7, 6, 5, 4, 3, 2, 1], timesPerWeek: null },
        t,
        'en-GB',
      ),
    ).toBe('coach.programme.cadenceText.daily');
  });

  it('six days are still named', () => {
    expect(
      cadenceText(
        { cadence: 'specific_days', daysOfWeek: [1, 2, 3, 4, 5, 6], timesPerWeek: null },
        t,
        'en-GB',
      ),
    ).toBe('Mon, Tue, Wed, Thu, Fri, Sat');
  });
});
