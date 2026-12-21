import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  charLength,
  checkDraft,
  draftOf,
  emptyDraft,
  groupLibrary,
  rowOf,
  sameDraft,
  titleIn,
  type Practice,
  type PracticeDraft,
} from './library';
import { PRACTICE_TYPES } from './practice';

const valid: PracticeDraft = {
  ...emptyDraft('breathwork'),
  titleEn: ' Box breathing ',
  titleEs: 'Respiración cuadrada',
  duration: '10',
};

function practice(id: string, over: Partial<Practice> = {}): Practice {
  return {
    id,
    type: 'yoga',
    titleEn: `Practice ${id}`,
    titleEs: `Práctica ${id}`,
    instructionsEn: '',
    instructionsEs: '',
    durationMin: 10,
    mediaUrl: null,
    isTemplate: false,
    archivedAt: null,
    inUse: false,
    used: false,
    ...over,
  };
}

describe('checkDraft', () => {
  it('passes a complete draft', () => {
    expect(checkDraft(valid)).toEqual({});
  });

  it('asks for both titles and a length', () => {
    expect(checkDraft(emptyDraft())).toEqual({
      titleEn: 'required',
      titleEs: 'required',
      duration: 'required',
    });
    expect(checkDraft({ ...valid, titleEs: '   ' })).toEqual({ titleEs: 'required' });
  });

  it('counts characters as the database does', () => {
    expect(checkDraft({ ...valid, titleEn: '🧘'.repeat(120) })).toEqual({});
    expect(checkDraft({ ...valid, titleEn: '🧘'.repeat(121) })).toEqual({ titleEn: 'tooLong' });
    expect(checkDraft({ ...valid, instructionsEs: 'a'.repeat(4001) })).toEqual({ instructionsEs: 'tooLong' });
    expect(checkDraft({ ...valid, instructionsEs: ` ${'a'.repeat(4000)} ` })).toEqual({});
  });

  it('takes whole minutes from 1 to 240', () => {
    for (const ok of ['1', '240', ' 45 ']) expect(checkDraft({ ...valid, duration: ok })).toEqual({});
    for (const bad of ['0', '241', '7.5', '-3', '1e2', 'ten'])
      expect(checkDraft({ ...valid, duration: bad })).toEqual({ duration: 'duration' });
  });

  it('takes an https link with no spaces, or none', () => {
    expect(checkDraft({ ...valid, mediaUrl: '' })).toEqual({});
    expect(checkDraft({ ...valid, mediaUrl: ' https://example.com/a?b=c ' })).toEqual({});
    for (const bad of [
      'http://example.com',
      'https://',
      'https://a b',
      'example.com',
      `https://${'a'.repeat(493)}`,
    ])
      expect(checkDraft({ ...valid, mediaUrl: bad })).toEqual({ mediaUrl: 'https' });
  });
});

describe('rowOf', () => {
  it('trims what it writes and stores no link as null', () => {
    expect(rowOf({ ...valid, instructionsEn: '  Breathe in for four.\n' })).toEqual({
      type: 'breathwork',
      title_en: 'Box breathing',
      title_es: 'Respiración cuadrada',
      instructions_en: 'Breathe in for four.',
      instructions_es: '',
      duration_min: 10,
      media_url: null,
      is_template: false,
    });
  });

  it('writes nothing while the draft has a problem', () => {
    expect(rowOf({ ...valid, duration: '0' })).toBeNull();
  });

  it('writes exactly the drafts the checks pass, within the table limits', () => {
    fc.assert(
      fc.property(
        fc.record({
          type: fc.constantFrom(...PRACTICE_TYPES),
          titleEn: fc.string({ maxLength: 130, unit: 'binary' }),
          titleEs: fc.string({ maxLength: 130, unit: 'binary' }),
          // Short, and around the 4,000-character limit, in any script (astral included).
          instructionsEn: fc.oneof(
            fc.string({ maxLength: 50, unit: 'binary' }),
            fc.string({ minLength: 3990, maxLength: 4010, unit: 'binary' }),
          ),
          instructionsEs: fc.oneof(
            fc.string({ maxLength: 50, unit: 'binary' }),
            fc.string({ minLength: 3990, maxLength: 4010, unit: 'binary' }),
          ),
          duration: fc.oneof(fc.integer({ min: -5, max: 300 }).map(String), fc.string({ maxLength: 4 })),
          mediaUrl: fc.oneof(
            fc.constant(''),
            fc.webUrl(),
            fc.string({ maxLength: 20, unit: 'binary' }),
            fc.string({ maxLength: 520, unit: 'binary' }).map((rest) => `https://${rest}`),
          ),
          isTemplate: fc.boolean(),
        }),
        (d) => {
          const row = rowOf(d);
          expect(row === null).toBe(Object.keys(checkDraft(d)).length > 0);
          if (row === null) return;
          expect(charLength(row.title_en)).toBeGreaterThanOrEqual(1);
          expect(charLength(row.title_en)).toBeLessThanOrEqual(120);
          expect(charLength(row.title_es)).toBeGreaterThanOrEqual(1);
          expect(charLength(row.title_es)).toBeLessThanOrEqual(120);
          expect(charLength(row.instructions_en)).toBeLessThanOrEqual(4000);
          expect(charLength(row.instructions_es)).toBeLessThanOrEqual(4000);
          expect(Number.isInteger(row.duration_min)).toBe(true);
          expect(row.duration_min).toBeGreaterThanOrEqual(1);
          expect(row.duration_min).toBeLessThanOrEqual(240);
          if (row.media_url !== null) {
            expect(charLength(row.media_url)).toBeLessThanOrEqual(500);
            // Nothing Postgres could read as space (it counts U+0085 among them).
            expect(row.media_url).toMatch(/^https:\/\/[^\s\u0085]+$/);
          }
        },
      ),
    );
  });
});

describe('draftOf', () => {
  const p = practice('a', { isTemplate: true, mediaUrl: 'https://example.com/v', durationMin: 20 });

  it('opens a practice as it is', () => {
    expect(draftOf(p)).toMatchObject({ duration: '20', mediaUrl: 'https://example.com/v', isTemplate: true });
    expect(draftOf(practice('b')).mediaUrl).toBe('');
  });

  it('copies a template as an ordinary practice', () => {
    expect(draftOf(p, { copy: true })).toMatchObject({ titleEn: 'Practice a', isTemplate: false });
  });

  it('round-trips through rowOf', () => {
    expect(rowOf(draftOf(p))).toMatchObject({ title_en: 'Practice a', duration_min: 20, is_template: true });
  });
});

describe('titleIn', () => {
  it('reads the title in the reader’s language', () => {
    expect(titleIn(practice('a'), 'es-ES')).toBe('Práctica a');
    expect(titleIn(practice('a'), 'en-GB')).toBe('Practice a');
  });
});

describe('groupLibrary', () => {
  it('groups current practices by type, in type order, templates first then by title', () => {
    const list = [
      practice('1', { type: 'strength', titleEn: 'Squats' }),
      practice('2', { type: 'yoga', titleEn: 'sun salutation' }),
      practice('3', { type: 'yoga', titleEn: 'Child’s pose' }),
      practice('4', { type: 'yoga', titleEn: 'Warrior', isTemplate: true }),
      practice('5', { type: 'meditation', titleEn: 'Old', archivedAt: '2026-12-01T00:00:00Z' }),
    ];
    const { groups, archived } = groupLibrary(list, 'en-GB');
    expect(groups.map((g) => [g.type, g.practices.map((p) => p.id)])).toEqual([
      ['yoga', ['4', '3', '2']],
      ['strength', ['1']],
    ]);
    expect(archived.map((p) => p.id)).toEqual(['5']);
  });

  it('sorts by the title in the reader’s language', () => {
    const list = [
      practice('a', { titleEn: 'A', titleEs: 'Z' }),
      practice('b', { titleEn: 'B', titleEs: 'Y' }),
    ];
    expect(groupLibrary(list, 'es').groups[0]?.practices.map((p) => p.id)).toEqual(['b', 'a']);
  });

  it('keeps every practice exactly once', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.record({
            id: fc.uuid(),
            type: fc.constantFrom(...PRACTICE_TYPES),
            titleEn: fc.string({ minLength: 1, maxLength: 5 }),
            archived: fc.boolean(),
            isTemplate: fc.boolean(),
          }),
          { selector: (r) => r.id },
        ),
        (rows) => {
          const list = rows.map((r) =>
            practice(r.id, {
              type: r.type,
              titleEn: r.titleEn,
              isTemplate: r.isTemplate,
              archivedAt: r.archived ? '2026-12-01T00:00:00Z' : null,
            }),
          );
          const { groups, archived } = groupLibrary(list, 'en');
          const ids = [...groups.flatMap((g) => g.practices), ...archived].map((p) => p.id).sort();
          expect(ids).toEqual(list.map((p) => p.id).sort());
          for (const g of groups) {
            expect(g.practices.length).toBeGreaterThan(0);
            expect(g.practices.every((p) => p.type === g.type && p.archivedAt === null)).toBe(true);
          }
          expect(archived.every((p) => p.archivedAt !== null)).toBe(true);
        },
      ),
    );
  });
});

describe('sameDraft', () => {
  it('ignores what trimming would drop, and notices anything else', () => {
    expect(sameDraft(valid, { ...valid, titleEn: 'Box breathing', duration: ' 10' })).toBe(true);
    expect(sameDraft(valid, { ...valid, isTemplate: true })).toBe(false);
    expect(sameDraft(valid, { ...valid, type: 'yoga' })).toBe(false);
    expect(sameDraft(valid, { ...valid, instructionsEs: 'Algo' })).toBe(false);
    expect(sameDraft(valid, { ...valid, mediaUrl: 'https://example.com' })).toBe(false);
  });

  it('agrees with rowOf: the same draft writes the same row', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 8 }), fc.string({ maxLength: 8 }), (pad, extra) => {
        const a = { ...valid, titleEs: `${pad.trim() ? '' : pad}Respiración${extra}` };
        const b = { ...a, titleEs: ` ${a.titleEs} ` };
        expect(sameDraft(a, b)).toBe(JSON.stringify(rowOf(a)) === JSON.stringify(rowOf(b)));
      }),
    );
  });
});
