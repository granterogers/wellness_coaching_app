import { describe, expect, it } from 'vitest';
import { checkDraft, rowOf } from '@/shared/library';
import { PRACTICE_TYPES } from '@/shared/practice';
import { isIllustration } from '@/ui/illustrations';
import { STARTER, starterByKey, starterDraft } from './starter';

describe('the starter set', () => {
  it('has one key each and covers every practice type', () => {
    const keys = STARTER.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    for (const type of PRACTICE_TYPES)
      expect(
        STARTER.some((s) => s.type === type),
        type,
      ).toBe(true);
  });

  it('opens every technique as a draft that saves as it stands', () => {
    for (const s of STARTER) {
      const draft = starterDraft(s);
      expect(checkDraft(draft), s.key).toEqual({});
      const row = rowOf(draft);
      expect(row, s.key).not.toBeNull();
      expect(row).toMatchObject({
        type: s.type,
        duration_min: s.durationMin,
        timer: s.timer,
        breath_pattern: s.timer === 'breath' ? s.breathPattern : null,
        is_template: false,
        audio_path: null,
      });
    }
  });

  it('draws only drawings the app has, and gives the pacer its counts', () => {
    for (const s of STARTER) {
      if (s.illustration !== null) expect(isIllustration(s.illustration), s.key).toBe(true);
      expect(s.timer === 'breath', s.key).toBe(s.breathPattern !== null);
    }
  });

  it('names one to three studies each, by their PubMed record', () => {
    for (const s of STARTER) {
      expect(s.research.length, s.key).toBeGreaterThanOrEqual(1);
      expect(s.research.length, s.key).toBeLessThanOrEqual(3);
      for (const r of s.research) expect(r.url).toMatch(/^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/$/);
    }
  });

  it('says it in both languages, step for step, and why it helps in each', () => {
    for (const s of STARTER) {
      expect(s.instructionsEs.split('\n').length, s.key).toBe(s.instructionsEn.split('\n').length);
      expect(s.benefitsEn.trim(), s.key).not.toBe('');
      expect(s.benefitsEs.trim(), s.key).not.toBe('');
      expect(s.titleEs.trim(), s.key).not.toBe('');
    }
  });

  it('is found by key, and an unknown key finds nothing', () => {
    const first = STARTER[0];
    expect(first && starterByKey(first.key)).toBe(first);
    expect(starterByKey('no-such-technique')).toBeUndefined();
    expect(starterByKey(null)).toBeUndefined();
  });
});
