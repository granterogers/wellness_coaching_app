import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { canonicalZone, sameZone, zoneChoices } from './zones';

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
