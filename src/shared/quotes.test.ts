import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { QUOTES, quoteFor, strideFor, type Quote } from './quotes';

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const day = fc.integer({ min: Date.UTC(1990, 0, 1), max: Date.UTC(2100, 0, 1) }).map((ms) => isoDay(ms));

describe('quotes', () => {
  it('has a line in both languages for every fact, short enough for one screen, and its source', () => {
    expect(QUOTES.length).toBeGreaterThanOrEqual(30);
    for (const q of QUOTES) {
      for (const text of [q.en, q.es]) {
        expect(text.trim()).toBe(text);
        expect(text.length).toBeGreaterThan(0);
        // A finding with its numbers, at the prompt size: four lines at most on the smallest phone.
        expect(text.length).toBeLessThanOrEqual(q.en === text ? 110 : 125);
        // One sentence, set whole: nothing that reads as a full stop before another sentence.
        expect(text).toMatch(/[.!?]$/);
        expect(text).not.toMatch(/[.!?]\s+\p{Lu}/u);
        // A number keeps to what it counts: "5 minutes" never breaks between the two (a year isn't
        // a count), nor "5-minute" or "20–30" at the dash, nor "5 or more minutes" anywhere.
        const loose = [...text.matchAll(/(\d(?:[\d.,]*\d)?%?) (?=\p{L})/gu)].map((m) => m[1]);
        expect(loose.filter((n) => !/^(19|20)\d\d$/.test(n ?? ''))).toEqual([]);
        expect(text).not.toMatch(/\d[-–](?!\u2060)/);
        expect(text).not.toMatch(/\d\u00a0or(?!\u00a0more\u00a0\p{L})/u);
      }
      // Every finding names its paper, and the paper is a DOI that can be checked.
      // Authors and year, read by a client at a glance; the paper is the link.
      expect(q.source).toMatch(/^\S[^,]*, (19|20)\d\d$/);
      expect(q.url).toMatch(/^https:\/\/doi\.org\/10\.\d{4,}\//);
    }
    expect(new Set(QUOTES.map((q) => q.url)).size).toBe(QUOTES.length);
    expect(new Set(QUOTES.map((q) => q.en)).size).toBe(QUOTES.length);
    expect(new Set(QUOTES.map((q) => q.es)).size).toBe(QUOTES.length);
  });

  it('gives the same quote all day', () => {
    fc.assert(
      fc.property(day, (d) => {
        expect(quoteFor(d)).toBe(quoteFor(d));
      }),
    );
  });

  it('gives a different quote the next day', () => {
    fc.assert(
      fc.property(fc.integer({ min: Date.UTC(1990, 0, 1), max: Date.UTC(2100, 0, 1) }), (ms) => {
        expect(quoteFor(isoDay(ms + 86_400_000))).not.toBe(quoteFor(isoDay(ms)));
      }),
    );
  });

  it('brings every quote round once in as many days as there are quotes', () => {
    fc.assert(
      fc.property(fc.integer({ min: Date.UTC(1990, 0, 1), max: Date.UTC(2100, 0, 1) }), (start) => {
        const seen = new Set<Quote>();
        for (let i = 0; i < QUOTES.length; i += 1) seen.add(quoteFor(isoDay(start + i * 86_400_000)));
        expect(seen.size).toBe(QUOTES.length);
      }),
      { numRuns: 20 },
    );
  });

  it('works for any list, including one quote and lists sharing a factor with the stride', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 60 }), day, (n, d) => {
        const list = Array.from({ length: n }, (_, i) => ({
          en: `e${String(i)}`,
          es: `s${String(i)}`,
          source: 'Author et al., 2020',
          url: 'https://doi.org/10.1/x',
        }));
        expect(list).toContain(quoteFor(d, list));
      }),
    );
    expect(strideFor(14)).toBe(9);
    expect(strideFor(30)).toBe(7);
  });

  it('refuses something that is not a date, and an empty list', () => {
    expect(() => quoteFor('28/12/2026')).toThrow(RangeError);
    expect(() => quoteFor('2026-12-28', [])).toThrow(RangeError);
  });
});
