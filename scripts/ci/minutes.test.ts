import { describe, expect, it } from 'vitest';
import { minutesThisMonth } from './minutes.ts';

describe('minutesThisMonth', () => {
  it('sums only this month’s Actions minutes', () => {
    const now = new Date('2026-12-14T10:00:00Z');
    expect(
      minutesThisMonth(
        [
          { date: '2026-12-01T00:00:00Z', product: 'actions', unitType: 'Minutes', quantity: 100 },
          { date: '2026-12-10T00:00:00Z', product: 'Actions', unitType: 'minutes', quantity: 50.5 },
          { date: '2026-11-30T00:00:00Z', product: 'actions', unitType: 'Minutes', quantity: 999 },
          { date: '2026-12-02T00:00:00Z', product: 'actions', unitType: 'GigabyteHours', quantity: 7 },
          { date: '2026-12-02T00:00:00Z', product: 'packages', unitType: 'Minutes', quantity: 7 },
        ],
        now,
      ),
    ).toBe(150.5);
  });
});
