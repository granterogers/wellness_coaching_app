import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BENEFITS_MAX,
  BREATH_START,
  breathOf,
  charLength,
  checkDraft,
  draftOf,
  emptyDraft,
  groupLibrary,
  guideOf,
  recordingFile,
  recordingLooksLike,
  RECORDING_MAX_BYTES,
  rowOf,
  sameDraft,
  STUDIES_MAX,
  STUDY_TITLE_MAX,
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
    illustration: null,
    daypart: null,
    timer: null,
    breath: null,
    benefitsEn: '',
    benefitsEs: '',
    research: [],
    audioPath: null,
    videoPath: null,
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
      illustration: null,
      daypart: null,
      timer: null,
      breath_pattern: null,
      benefits_en: '',
      benefits_es: '',
      research: [],
      audio_path: null,
      video_path: null,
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
        (typed) => {
          const d: PracticeDraft = { ...emptyDraft(), ...typed };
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

describe('the guide', () => {
  const guided: PracticeDraft = {
    ...valid,
    illustration: 'box-breathing',
    daypart: 'night',
    timer: 'breath',
    breath: [' 4', '7', '8 ', '0'],
    benefitsEn: ' Slows the breath. ',
    benefitsEs: 'Calma la respiración.',
    research: [
      { title: ' A trial ', url: ' https://pubmed.ncbi.nlm.nih.gov/1/ ' },
      { title: ' ', url: '' },
    ],
    audioPath: 'c/a.mp3',
  };

  it('writes what the guide holds, trimmed, without the studies left blank', () => {
    expect(rowOf(guided)).toMatchObject({
      illustration: 'box-breathing',
      daypart: 'night',
      timer: 'breath',
      breath_pattern: [4, 7, 8, 0],
      benefits_en: 'Slows the breath.',
      benefits_es: 'Calma la respiración.',
      research: [{ title: 'A trial', url: 'https://pubmed.ncbi.nlm.nih.gov/1/' }],
      audio_path: 'c/a.mp3',
    });
  });

  it('sends the counts only with the pacer, and keeps them typed meanwhile', () => {
    const countdown = { ...guided, timer: 'countdown' as const, breath: ['x', '', '', ''] as const };
    expect(checkDraft(countdown)).toEqual({});
    expect(rowOf(countdown)).toMatchObject({ timer: 'countdown', breath_pattern: null });
    expect(sameDraft(countdown, { ...countdown, breath: BREATH_START })).toBe(true);
    expect(sameDraft(guided, { ...guided, breath: ['4', '7', '8', '1'] })).toBe(false);
    expect(rowOf({ ...guided, timer: '' })).toMatchObject({ timer: null, breath_pattern: null });
  });

  it('holds the pacer to the table’s counts: in and out at least 1, holds 0, none over 20', () => {
    expect(breathOf(['1', '0', '1', '0'])).toEqual([1, 0, 1, 0]);
    expect(breathOf(['20', '20', '20', '20'])).toEqual([20, 20, 20, 20]);
    for (const bad of [
      ['0', '0', '1', '0'],
      ['1', '0', '0', '0'],
      ['21', '0', '1', '0'],
      ['1', '-1', '1', '0'],
      ['1.5', '0', '1', '0'],
      ['', '0', '1', '0'],
      ['1', '0', '1'],
    ])
      expect(breathOf(bad), bad.join(',')).toBeNull();
    expect(checkDraft({ ...guided, breath: ['4', '4', '0', '4'] })).toEqual({ breath: 'breath' });
  });

  it('asks each study for a title and an https link, by its place in the form', () => {
    const research = [
      { title: '', url: 'https://doi.org/1' },
      { title: 'Ok', url: 'http://doi.org/2' },
      { title: 'a'.repeat(301), url: 'https://doi.org/3 x' },
    ];
    expect(checkDraft({ ...guided, research })).toEqual({
      'research.0.title': 'required',
      'research.1.url': 'https',
      'research.2.title': 'tooLong',
      'research.2.url': 'https',
    });
  });

  it('keeps why it helps to 1,500 characters in each language', () => {
    expect(checkDraft({ ...guided, benefitsEs: 'a'.repeat(1500) })).toEqual({});
    expect(checkDraft({ ...guided, benefitsEs: 'a'.repeat(1501) })).toEqual({ benefitsEs: 'tooLong' });
  });

  it('a copy from a template leaves its recording behind', () => {
    const p = practice('t', {
      timer: 'breath',
      breath: [4, 4, 4, 4],
      audioPath: 'c/t.mp3',
      isTemplate: true,
    });
    expect(draftOf(p).audioPath).toBe('c/t.mp3');
    expect(draftOf(p, { copy: true })).toMatchObject({
      audioPath: null,
      timer: 'breath',
      breath: ['4', '4', '4', '4'],
    });
  });

  it('reads a stored guide as Today does, dropping what it can’t use', () => {
    expect(
      guideOf({
        illustration: 'Bad Name',
        daypart: 'dusk',
        timer: 'breath',
        breath_pattern: [4, 4],
        benefits_en: 'Why',
        research: [
          { title: 'T', url: 'http://x' },
          { title: 'U', url: 'https://x' },
        ],
        audio_path: 'nope',
      }),
    ).toEqual({
      illustration: null,
      daypart: null,
      timer: null,
      breath: null,
      benefitsEn: 'Why',
      benefitsEs: '',
      research: [{ title: 'U', url: 'https://x' }],
      audioPath: null,
      videoPath: null,
    });
  });
});

describe('recordingLooksLike', () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  const text = (s: string) => new TextEncoder().encode(s);

  it('an MP3 starts with an ID3 tag or a frame sync', () => {
    expect(recordingLooksLike(text('ID3\u0004\u0000\u0000'), 'mp3')).toBe(true);
    expect(recordingLooksLike(bytes(0xff, 0xfb, 0x90, 0x64), 'mp3')).toBe(true);
    expect(recordingLooksLike(bytes(0xff, 0xf3, 0x40), 'mp3')).toBe(true);
  });

  it('an M4A has its ftyp box at byte 4', () => {
    expect(recordingLooksLike(bytes(0, 0, 0, 0x1c, ...text('ftypM4A ')), 'm4a')).toBe(true);
  });

  it('turns away text, pictures, an empty head and the other format', () => {
    expect(recordingLooksLike(text('not audio\n'), 'mp3')).toBe(false);
    expect(recordingLooksLike(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'mp3')).toBe(false);
    expect(recordingLooksLike(text('%PDF-1.7'), 'm4a')).toBe(false);
    expect(recordingLooksLike(bytes(), 'mp3')).toBe(false);
    expect(recordingLooksLike(bytes(), 'm4a')).toBe(false);
    expect(recordingLooksLike(bytes(0xff, 0x1b), 'mp3')).toBe(false);
    expect(recordingLooksLike(bytes(0, 0, 0, 0x1c, ...text('ftypM4A ')), 'mp3')).toBe(false);
    expect(recordingLooksLike(text('ID3\u0004'), 'm4a')).toBe(false);
  });
});

describe('recordingFile', () => {
  it('takes MP3 and M4A up to the bucket’s 50 MiB, by type or else by name', () => {
    expect(recordingFile('Nidra.MP3', 'audio/mpeg', 10)).toEqual({ ext: 'mp3', contentType: 'audio/mpeg' });
    expect(recordingFile('a.m4a', 'audio/x-m4a', 10)).toEqual({ ext: 'm4a', contentType: 'audio/mp4' });
    expect(recordingFile('a.m4a', '', 10)).toEqual({ ext: 'm4a', contentType: 'audio/mp4' });
    expect(recordingFile('a', 'audio/mp4', RECORDING_MAX_BYTES)).toEqual({
      ext: 'm4a',
      contentType: 'audio/mp4',
    });
    expect(recordingFile('a.mp3', 'audio/mpeg', RECORDING_MAX_BYTES + 1)).toBe('size');
    expect(recordingFile('a.mp3', 'audio/mpeg', 0)).toBe('size');
    expect(recordingFile('a.wav', 'audio/wav', 10)).toBe('type');
    expect(recordingFile('a.ogg', '', 10)).toBe('type');
    expect(recordingFile('a.mp3', 'video/mp4', 10)).toBe('type');
  });
});

describe('the guide, against the table’s checks', () => {
  const count = fc.oneof(fc.integer({ min: -2, max: 23 }).map(String), fc.string({ maxLength: 3 }));
  const text = (max: number) =>
    fc.oneof(
      fc.string({ maxLength: 40, unit: 'binary' }),
      fc.string({ minLength: max - 5, maxLength: max + 5, unit: 'binary' }),
    );
  const study = fc.record({
    title: fc.oneof(fc.constant(''), fc.constant(' '), text(STUDY_TITLE_MAX)),
    url: fc.oneof(
      fc.constant(''),
      fc.webUrl(),
      fc.string({ maxLength: 20, unit: 'binary' }),
      fc.string({ maxLength: 510, unit: 'binary' }).map((rest) => `https://${rest}`),
    ),
  });
  it('writes a guide only when it would pass the table, and always within its limits', () => {
    fc.assert(
      fc.property(
        fc.record({
          timer: fc.constantFrom('', 'countdown', 'breath'),
          breath: fc.tuple(count, count, count, count),
          benefitsEn: text(BENEFITS_MAX),
          benefitsEs: text(BENEFITS_MAX),
          research: fc.array(study, { maxLength: STUDIES_MAX }),
        }),
        (guide) => {
          const d: PracticeDraft = { ...valid, ...guide };
          const row = rowOf(d);
          expect(row === null).toBe(Object.keys(checkDraft(d)).length > 0);
          if (row === null) return;
          expect(row.breath_pattern !== null).toBe(row.timer === 'breath');
          if (row.breath_pattern) {
            const [a, b, c, e] = row.breath_pattern;
            for (const [v, least] of [
              [a, 1],
              [b, 0],
              [c, 1],
              [e, 0],
            ] as const) {
              expect(Number.isInteger(v)).toBe(true);
              expect(v).toBeGreaterThanOrEqual(least);
              expect(v).toBeLessThanOrEqual(20);
            }
          }
          expect(row.research.length).toBeLessThanOrEqual(STUDIES_MAX);
          for (const r of row.research) {
            expect(charLength(r.title)).toBeGreaterThanOrEqual(1);
            expect(charLength(r.title)).toBeLessThanOrEqual(STUDY_TITLE_MAX);
            expect(charLength(r.url)).toBeLessThanOrEqual(500);
            // The table's own pattern: https, then no white space (Postgres's \s).
            expect(r.url).toMatch(/^https:\/\/[^\s\u0085]+$/);
          }
          expect(charLength(row.benefits_en)).toBeLessThanOrEqual(BENEFITS_MAX);
          expect(charLength(row.benefits_es)).toBeLessThanOrEqual(BENEFITS_MAX);
        },
      ),
    );
  });
});
