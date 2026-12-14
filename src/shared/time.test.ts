import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  addDays,
  asLocalDate,
  daysBetween,
  isLocalDate,
  isoDayOfWeek,
  isoWeekStart,
  localDateIn,
} from './time';

const arbDate = fc
  .date({ min: new Date('2000-01-01T00:00:00Z'), max: new Date('2100-12-31T00:00:00Z'), noInvalidDate: true })
  .map((d) => asLocalDate(d.toISOString().slice(0, 10)));

describe('isLocalDate', () => {
  it('accepts real calendar dates and rejects impossible ones', () => {
    expect(isLocalDate('2024-02-29')).toBe(true);
    expect(isLocalDate('2023-02-29')).toBe(false);
    expect(isLocalDate('2024-13-01')).toBe(false);
    expect(isLocalDate('24-01-01')).toBe(false);
    expect(() => asLocalDate('nope')).toThrow(RangeError);
  });
});

describe('localDateIn', () => {
  const instant = new Date('2026-03-29T00:30:00Z'); // UK clocks go forward at 01:00 UTC

  it('resolves the date per time zone, including half-hour and fixed offsets', () => {
    expect(localDateIn(instant, 'Europe/London')).toBe('2026-03-29');
    expect(localDateIn(new Date('2026-06-30T23:30:00Z'), 'Europe/London')).toBe('2026-07-01');
    expect(localDateIn(new Date('2026-06-30T18:29:00Z'), 'Asia/Kolkata')).toBe('2026-06-30');
    expect(localDateIn(new Date('2026-06-30T18:30:00Z'), 'Asia/Kolkata')).toBe('2026-07-01');
    // Cape Verde: UTC−1 all year.
    expect(localDateIn(new Date('2026-07-01T00:30:00Z'), 'Atlantic/Cape_Verde')).toBe('2026-06-30');
    expect(localDateIn(new Date('2026-07-01T01:00:00Z'), 'Atlantic/Cape_Verde')).toBe('2026-07-01');
  });

  it('throws on an unknown zone', () => {
    expect(() => localDateIn(instant, 'Mars/Olympus')).toThrow();
  });
});

describe('date arithmetic', () => {
  it('addDays and daysBetween are inverses', () => {
    fc.assert(
      fc.property(arbDate, fc.integer({ min: -3000, max: 3000 }), (d, n) => {
        expect(daysBetween(d, addDays(d, n))).toBe(n);
      }),
    );
  });

  it('handles month and leap-year boundaries', () => {
    expect(addDays(asLocalDate('2024-02-28'), 1)).toBe('2024-02-29');
    expect(addDays(asLocalDate('2023-12-31'), 1)).toBe('2024-01-01');
  });
});

describe('ISO weeks', () => {
  it('weeks start on Monday', () => {
    expect(isoDayOfWeek(asLocalDate('2026-12-14'))).toBe(1);
    expect(isoDayOfWeek(asLocalDate('2026-12-20'))).toBe(7);
    expect(isoWeekStart(asLocalDate('2026-12-20'))).toBe('2026-12-14');
  });

  it('every date sits within 0–6 days after its week start, which is a Monday', () => {
    fc.assert(
      fc.property(arbDate, (d) => {
        const start = isoWeekStart(d);
        expect(isoDayOfWeek(start)).toBe(1);
        const gap = daysBetween(start, d);
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThanOrEqual(6);
      }),
    );
  });
});
