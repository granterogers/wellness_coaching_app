import { describe, expect, it } from 'vitest';
import { formatBytes, formatCount, isNear, LIMITS } from './limits';

describe('usage limits', () => {
  it('says a limit is near from four fifths on, never for a zero limit', () => {
    expect(isNear(79, 100)).toBe(false);
    expect(isNear(80, 100)).toBe(true);
    expect(isNear(120, 100)).toBe(true);
    expect(isNear(0, 0)).toBe(false);
    expect(isNear(LIMITS.callsMonth * 0.8, LIMITS.callsMonth)).toBe(true);
  });

  it('writes sizes in the unit that fits, with a decimal only below ten', () => {
    expect(formatBytes(0, 'en-GB')).toBe('0 kB');
    expect(formatBytes(512, 'en-GB')).toBe('1 kB');
    expect(formatBytes(3345, 'en-GB')).toBe('3.3 kB');
    expect(formatBytes(14_390_963, 'en-GB')).toBe('14 MB');
    expect(formatBytes(5.25 * 1024 * 1024, 'en-GB')).toBe('5.3 MB');
    expect(formatBytes(LIMITS.databaseBytes, 'en-GB')).toBe('500 MB');
    expect(formatBytes(LIMITS.storageBytes, 'en-GB')).toBe('1 GB');
    expect(formatBytes(LIMITS.storageBytes, 'es')).toBe('1 GB');
    expect(formatBytes(5.25 * 1024 * 1024, 'es')).toBe('5,3 MB');
  });

  it('moves up a unit when rounding reaches 1,024, and never calls a few bytes nothing', () => {
    expect(formatBytes(1023.7 * 1024 * 1024, 'en-GB')).toBe('1 GB');
    expect(formatBytes(1023.9 * 1024, 'en-GB')).toBe('1 MB');
    expect(formatBytes(1023.4 * 1024, 'en-GB')).toBe('1,023 kB');
    expect(formatBytes(1, 'en-GB')).toBe('< 1 kB');
    expect(formatBytes(511, 'en-GB')).toBe('< 1 kB');
    expect(formatBytes(2 * 1024 * 1024 * 1024, 'en-GB')).toBe('2 GB');
  });

  it('writes counts with the language’s grouping', () => {
    expect(formatCount(500_000, 'en-GB')).toBe('500,000');
    expect(formatCount(3000, 'en-GB')).toBe('3,000');
    expect(formatCount(500_000, 'es')).toBe('500.000');
  });
});

describe('the download estimate’s limit', () => {
  it('is the free plan’s 5 GB, written as such, and close from 4 GB', () => {
    expect(formatBytes(LIMITS.downloadsBytes, 'en-GB')).toBe('5 GB');
    expect(isNear(4 * 1024 * 1024 * 1024 - 1, LIMITS.downloadsBytes)).toBe(false);
    expect(isNear(4 * 1024 * 1024 * 1024, LIMITS.downloadsBytes)).toBe(true);
  });
});
