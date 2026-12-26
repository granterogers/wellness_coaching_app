import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import es from './locales/es.json';

/** Every string in a locale file, with its key path. */
function strings(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
  }
  return [];
}

// DECISIONS 2026-12-25: the app speaks of "your coach", never the coach by name; the brand,
// Grant Rogers Wellness, stays.
describe('client copy', () => {
  for (const [name, file] of Object.entries({ en, es })) {
    it(`never names the coach outside the brand: ${name}`, () => {
      expect(strings(file).filter(([, s]) => /\bGrant\b(?! Rogers)/.test(s))).toEqual([]);
    });
  }
});
