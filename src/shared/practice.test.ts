import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isPracticeType, MOODS, PRACTICE_TINT, PRACTICE_TYPES } from './practice';

describe('practice types', () => {
  it('has exactly the seven types from the brief', () => {
    expect([...PRACTICE_TYPES].sort()).toEqual(
      ['breathwork', 'mantra', 'meditation', 'mobility', 'strength', 'stretching', 'yoga'].sort(),
    );
  });

  it('gives every type its own tint, using all seven', () => {
    const tints = PRACTICE_TYPES.map((t) => PRACTICE_TINT[t]);
    expect(new Set(tints).size).toBe(7);
    expect([...tints].sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('recognises only known types', () => {
    for (const t of PRACTICE_TYPES) expect(isPracticeType(t)).toBe(true);
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(isPracticeType(s)).toBe((PRACTICE_TYPES as readonly string[]).includes(s));
      }),
    );
  });

  it('moods run 1 to 5', () => {
    expect(MOODS).toEqual([1, 2, 3, 4, 5]);
  });
});
