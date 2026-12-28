import { afterEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { canonicalZone, forgetZoneAnswers, sameZone, zoneChoices } from './zones';

describe('canonicalZone', () => {
  it('gives today’s name for a renamed zone', () => {
    expect(canonicalZone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(canonicalZone('Europe/Kiev')).toBe('Europe/Kyiv');
    expect(canonicalZone('Asia/Saigon')).toBe('Asia/Ho_Chi_Minh');
    expect(canonicalZone('Asia/Katmandu')).toBe('Asia/Kathmandu');
    expect(canonicalZone('Asia/Rangoon')).toBe('Asia/Yangon');
    expect(canonicalZone('America/Godthab')).toBe('America/Nuuk');
    expect(canonicalZone('Etc/UTC')).toBe('UTC');
  });

  it('leaves today’s names, and names it doesn’t know, as they are', () => {
    for (const zone of ['Asia/Kolkata', 'Europe/Kyiv', 'Europe/London', 'America/New_York', 'UTC'])
      expect(canonicalZone(zone)).toBe(zone);
    expect(canonicalZone('Mars/Olympus_Mons')).toBe('Mars/Olympus_Mons');
    expect(canonicalZone('')).toBe('');
  });

  it('is settled after one step', () => {
    const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    for (const zone of [...zones, 'Asia/Calcutta', 'Europe/Kiev', 'Etc/GMT'])
      expect(canonicalZone(canonicalZone(zone))).toBe(canonicalZone(zone));
  });
});

describe('sameZone', () => {
  it('matches a zone under either spelling, both ways round', () => {
    expect(sameZone('Asia/Calcutta', 'Asia/Kolkata')).toBe(true);
    expect(sameZone('Asia/Kolkata', 'Asia/Calcutta')).toBe(true);
    expect(sameZone('Europe/Kiev', 'Europe/Kyiv')).toBe(true);
    expect(sameZone('Europe/London', 'Europe/London')).toBe(true);
  });

  it('tells different zones apart', () => {
    expect(sameZone('Asia/Kolkata', 'Asia/Kathmandu')).toBe(false);
    expect(sameZone('Europe/London', 'Europe/Dublin')).toBe(false);
    expect(sameZone('Europe/Kyiv', 'Europe/Moscow')).toBe(false);
  });

  it('is symmetric', () => {
    const zone = fc.constantFrom(
      'Asia/Calcutta',
      'Asia/Kolkata',
      'Europe/Kiev',
      'Europe/Kyiv',
      'UTC',
      'Etc/UTC',
      'Europe/London',
    );
    fc.assert(
      fc.property(zone, zone, (a, b) => {
        expect(sameZone(a, b)).toBe(sameZone(b, a));
      }),
    );
  });
});

describe('zoneChoices', () => {
  it('lists each zone once, by today’s name, in order', () => {
    expect(
      zoneChoices(['Asia/Calcutta', 'Asia/Kolkata', 'Europe/Kiev', 'Europe/London'], 'Europe/London'),
    ).toEqual(['Asia/Kolkata', 'Europe/Kyiv', 'Europe/London']);
  });

  it('includes the current zone, by today’s name', () => {
    expect(zoneChoices(['Europe/London'], 'Asia/Calcutta')).toEqual(['Asia/Kolkata', 'Europe/London']);
    expect(zoneChoices([], 'Europe/Madrid')).toEqual(['Europe/Madrid']);
  });

  it('never lists a zone twice, whatever the engine lists', () => {
    const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    const choices = zoneChoices([...zones, 'Asia/Calcutta', 'Asia/Kolkata'], 'Asia/Calcutta');
    expect(new Set(choices).size).toBe(choices.length);
    expect(choices).toContain('Asia/Kolkata');
    expect(choices).not.toContain('Asia/Calcutta');
  });
});

describe('an engine with older zone data', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    forgetZoneAnswers();
  });

  /** An engine that has never heard of Europe/Kyiv, as older ones haven't. */
  function refuseKyiv() {
    const Real = Intl.DateTimeFormat;
    function OlderDateTimeFormat(locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
      if (options?.timeZone === 'Europe/Kyiv')
        throw new RangeError('Invalid time zone specified: Europe/Kyiv');
      return new Real(locales, options);
    }
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(
      OlderDateTimeFormat as unknown as typeof Intl.DateTimeFormat,
    );
    forgetZoneAnswers();
  }

  it('keeps an old name it can use rather than a new one it would refuse', () => {
    refuseKyiv();
    expect(canonicalZone('Europe/Kiev')).toBe('Europe/Kiev');
    expect(() => new Intl.DateTimeFormat('en', { timeZone: canonicalZone('Europe/Kiev') })).not.toThrow();
    // The other renames still apply.
    expect(canonicalZone('Asia/Calcutta')).toBe('Asia/Kolkata');
  });

  it('lists the old name, once, and still matches a profile saved under it', () => {
    refuseKyiv();
    expect(zoneChoices(['Europe/Kiev', 'Europe/London'], 'Europe/Kiev')).toEqual([
      'Europe/Kiev',
      'Europe/London',
    ]);
    expect(sameZone('Europe/Kiev', 'Europe/Kiev')).toBe(true);
  });
});
