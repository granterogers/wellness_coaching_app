import { describe, expect, it } from 'vitest';
import { sessionDay } from './dates';

const at = new Date('2027-01-03T16:00:00Z');

describe('sessionDay', () => {
  it('this year: weekday, day and month', () => {
    expect(sessionDay('en-GB', new Date('2026-12-30T16:00:00Z'), false, 'Europe/London')).toBe('Wed 30 Dec');
  });

  it('another year: the same words with the year after them, no extra comma', () => {
    expect(sessionDay('en-GB', at, true, 'Europe/London')).toBe('Sun 3 Jan 2027');
    expect(sessionDay('es', at, true, 'Europe/London')).toBe(
      `${sessionDay('es', at, false, 'Europe/London')} 2027`,
    );
  });

  it('in the zone given', () => {
    expect(sessionDay('en-GB', new Date('2027-01-03T23:30:00Z'), false, 'Asia/Tokyo')).toBe('Mon 4 Jan');
  });
});
