import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { changedFields, cleanDetails, SCREENING_FIELDS, screeningHistory, type Screening } from './screening';

function version(id: number, over: Partial<Screening> = {}): Screening {
  return {
    id,
    basedOnId: id > 1 ? id - 1 : null,
    injury: false,
    condition: false,
    pregnant: false,
    details: null,
    createdAt: `2026-12-${String(id).padStart(2, '0')}T09:00:00Z`,
    ...over,
  };
}

describe('cleanDetails', () => {
  it('treats blank as nothing and trims the rest', () => {
    expect(cleanDetails(null)).toBeNull();
    expect(cleanDetails('   \n')).toBeNull();
    expect(cleanDetails('  Sore knee \n')).toBe('Sore knee');
  });
});

describe('changedFields', () => {
  it('names nothing for the first version', () => {
    expect(changedFields(version(1, { injury: true }), undefined)).toEqual([]);
  });

  it('names each answer that differs, in question order', () => {
    const before = version(1, { injury: true, details: 'Knee' });
    const after = version(2, { injury: false, pregnant: true, details: 'Knee, better now' });
    expect(changedFields(after, before)).toEqual(['injury', 'pregnant', 'details']);
  });

  it('names nothing when only the date differs', () => {
    expect(changedFields(version(2), version(1))).toEqual([]);
  });
});

describe('screeningHistory', () => {
  it('is null before the client has answered', () => {
    expect(screeningHistory([])).toBeNull();
  });

  it('puts the newest first, whatever order the rows came in, each compared with the one before', () => {
    const v1 = version(1, { injury: true });
    const v2 = version(2, { injury: true, condition: true });
    const v3 = version(3, { condition: true });
    const h = screeningHistory([v2, v3, v1]);
    expect(h?.current).toEqual({ screening: v3, changed: ['injury'] });
    expect(h?.earlier).toEqual([
      { screening: v2, changed: ['condition'] },
      { screening: v1, changed: [] },
    ]);
  });

  const answers = fc.record({
    injury: fc.boolean(),
    condition: fc.boolean(),
    pregnant: fc.boolean(),
    details: fc.option(fc.constantFrom('Knee', 'Back', 'Asthma'), { nil: null }),
  });

  it('keeps every version once, and a field is changed exactly when it differs from the older neighbour', () => {
    fc.assert(
      fc.property(fc.array(answers, { maxLength: 8 }), (list) => {
        const versions = list.map((a, i) => version(i + 1, a));
        const h = screeningHistory([...versions].reverse());
        if (versions.length === 0) return h === null;
        const all = h ? [h.current, ...h.earlier] : [];
        expect(all.map((v) => v.screening.id)).toEqual(versions.map((v) => v.id).reverse());
        for (const [i, v] of all.entries()) {
          const older = all[i + 1]?.screening;
          for (const f of SCREENING_FIELDS)
            expect(v.changed.includes(f)).toBe(older !== undefined && older[f] !== v.screening[f]);
        }
        return true;
      }),
    );
  });
});
