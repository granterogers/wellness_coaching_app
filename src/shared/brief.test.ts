import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BRIEF_DAYS, BRIEF_NOTES, excerpt, sessionBrief } from './brief';
import type { Feeling, WeekReflection } from './clientDetail';
import { addDays, asLocalDate, type LocalDate } from './time';
import type { TickStatus } from './queue';
import type { WeekItem } from './week';

const TODAY = asLocalDate('2026-12-16');

function item(day: LocalDate, over: Partial<WeekItem> = {}): WeekItem {
  return {
    day,
    item_id: 'i1',
    practice_id: 'p1',
    type: 'yoga',
    title_en: 'Sun salute',
    title_es: 'Saludo al sol',
    time_of_day: 'morning',
    sort_order: 1,
    status: null,
    rest_day: false,
    ...over,
  };
}

function feeling(id: number, day: LocalDate, mood: number, note: string | null = null): Feeling {
  return {
    id,
    day,
    mood,
    note,
    createdAt: `${day}T09:00:00Z`,
    practiceType: 'yoga',
    titleEn: 'Sun salute',
    titleEs: 'Saludo al sol',
  };
}

const reflection = (id: number, weekStart: LocalDate, text: string | null): WeekReflection => ({
  id,
  weekStart,
  mood: 4,
  text,
  updatedAt: `${weekStart}T20:00:00Z`,
});

const brief = (over: Partial<Parameters<typeof sessionBrief>[0]> = {}) =>
  sessionBrief({
    items: [],
    restDays: [],
    feelings: [],
    reflections: [],
    today: TODAY,
    language: 'en',
    ...over,
  });

/** One practice due every day of the 28, done on the days `done` says. */
const daily = (done: (offset: number) => TickStatus | null, practice = 'p1', title = 'Sun salute') =>
  Array.from({ length: 2 * BRIEF_DAYS }, (_, i) =>
    item(addDays(TODAY, -i), { practice_id: practice, title_en: title, status: done(i) }),
  );

describe('sessionBrief', () => {
  it('the last fortnight against the one before: days practised, rest days, feeling', () => {
    const b = brief({
      // Every day this fortnight but two; every other day the fortnight before.
      items: daily((i) => (i < BRIEF_DAYS ? (i === 3 || i === 5 ? null : 'done') : i % 2 ? 'partial' : null)),
      restDays: [addDays(TODAY, -1)],
      feelings: [feeling(1, TODAY, 5), feeling(2, addDays(TODAY, -2), 3), feeling(3, addDays(TODAY, -20), 2)],
    });
    expect(b.last).toEqual({
      from: addDays(TODAY, -13),
      to: TODAY,
      scheduled: 13,
      practised: 11,
      restDays: 1,
      mood: 4,
    });
    expect(b.before).toEqual({
      from: addDays(TODAY, -27),
      to: addDays(TODAY, -14),
      scheduled: 14,
      practised: 7,
      restDays: 0,
      mood: 2,
    });
  });

  it('nothing due and nothing shared: zeros and no feeling, never a guess', () => {
    const b = brief();
    expect(b.last).toMatchObject({ scheduled: 0, practised: 0, restDays: 0, mood: null });
    expect(b.before).toMatchObject({ scheduled: 0, practised: 0, mood: null });
    expect(b.slipping).toBeNull();
    expect(b.said).toEqual([]);
    expect(b.reflection).toBeNull();
  });

  it('the practice slipping: done least, among those due often enough, at most half the time', () => {
    const b = brief({
      items: [
        ...daily((i) => (i % 4 === 0 ? 'done' : null), 'p1', 'Breath'), // 25%
        ...daily((i) => (i % 3 === 0 ? 'done' : null), 'p2', 'Stretch'), // 35%
        ...daily(() => 'done', 'p3', 'Walk'),
        // Due three times, never done: too few to say.
        item(TODAY, { practice_id: 'p4', title_en: 'Rare' }),
        item(addDays(TODAY, -7), { practice_id: 'p4', title_en: 'Rare' }),
        item(addDays(TODAY, -14), { practice_id: 'p4', title_en: 'Rare' }),
      ],
    });
    expect(b.slipping).toMatchObject({ practiceId: 'p1', title: 'Breath', due: 28, done: 7, percent: 25 });
    // Exactly half (today done) is slipping; more than half isn't.
    expect(brief({ items: daily((i) => (i % 2 ? null : 'done')) }).slipping).toMatchObject({ percent: 50 });
    expect(brief({ items: daily((i) => (i % 3 === 1 ? null : 'done')) }).slipping).toBeNull();
  });

  it('slipping needs four times due: three is too few to say', () => {
    const due = (n: number) =>
      Array.from({ length: n }, (_, k) =>
        item(addDays(TODAY, -1 - 7 * k), { practice_id: 'p9', title_en: 'Weekly' }),
      );
    expect(brief({ items: due(3) }).slipping).toBeNull();
    expect(brief({ items: due(4) }).slipping).toMatchObject({ practiceId: 'p9', due: 4, percent: 0 });
  });

  it('slipping, among equals: the one due most', () => {
    const b = brief({
      items: [
        ...[1, 2, 3, 4].map((k) => item(addDays(TODAY, -k), { practice_id: 'few', title_en: 'Few' })),
        ...daily((i) => (i === 0 ? 'done' : null), 'many', 'Many').filter((_, i) => i > 0),
      ],
    });
    expect(b.slipping).toMatchObject({ practiceId: 'many', percent: 0 });
  });

  it('an ended link: slipping counts its last day in full, missed or not', () => {
    const last = asLocalDate('2026-10-17');
    const items = [
      item(last),
      item(addDays(last, -1)),
      item(addDays(last, -2)),
      item(addDays(last, -3), { status: 'done' }),
    ];
    expect(brief({ today: last, underWay: false, items }).slipping).toMatchObject({
      practiceId: 'p1',
      due: 4,
      done: 1,
      percent: 25,
    });
    // While a day is under way, the same day not yet done isn't due: three is too few to say.
    expect(brief({ today: last, items }).slipping).toBeNull();
  });

  it('today still under way: a practice not yet done today isn’t counted as due; one done is', () => {
    const morning = brief({
      items: [item(TODAY), item(TODAY, { practice_id: 'p2', status: 'done' }), item(addDays(TODAY, -1))],
    });
    expect(morning.last).toMatchObject({ scheduled: 2, practised: 1 });
    expect(brief({ items: [item(TODAY)] }).last).toMatchObject({ scheduled: 0, practised: 0 });
  });

  it('an ended link: the fortnights end on its last day, which counts in full', () => {
    const last = asLocalDate('2026-10-17');
    const items = [item(last), item(addDays(last, -1), { status: 'done' })];
    expect(brief({ today: last, underWay: false, items }).last).toMatchObject({
      from: addDays(last, -13),
      to: last,
      scheduled: 2,
      practised: 1,
    });
  });

  it('their words: feelings with a note this fortnight, newest first, at most four', () => {
    const feelings = [
      ...Array.from({ length: 8 }, (_, i) => feeling(10 + i, addDays(TODAY, -i), 4, `Note ${String(i)}`)),
      feeling(30, TODAY, 5, '   '),
      feeling(31, TODAY, 5, null),
      feeling(32, addDays(TODAY, -BRIEF_DAYS), 2, 'Before the fortnight'),
    ];
    const b = brief({ feelings });
    expect(b.saidCount).toBe(8);
    expect(b.said.map((f) => f.note)).toEqual(['Note 0', 'Note 1', 'Note 2', 'Note 3']);
    expect(b.said).toHaveLength(BRIEF_NOTES);
  });

  it('the latest reflection with words, from the last four weeks', () => {
    const b = brief({
      reflections: [
        reflection(1, asLocalDate('2026-12-07'), 'Slept better.'),
        reflection(2, asLocalDate('2026-12-14'), null),
        reflection(3, asLocalDate('2026-11-30'), 'Busy week.'),
      ],
    });
    expect(b.reflection?.id).toBe(1);
    expect(
      brief({ reflections: [reflection(4, asLocalDate('2026-11-09'), 'Long ago.')] }).reflection,
    ).toBeNull();
    expect(
      brief({ reflections: [reflection(5, asLocalDate('2026-11-16'), 'Four weeks back.')] }).reflection?.id,
    ).toBe(5);
  });

  it('ties: the later written first', () => {
    const same = [feeling(1, TODAY, 4, 'First'), feeling(2, TODAY, 4, 'Second')];
    expect(brief({ feelings: same }).said.map((f) => f.id)).toEqual([2, 1]);
    const week = asLocalDate('2026-12-14');
    expect(brief({ reflections: [reflection(7, week, 'A'), reflection(8, week, 'B')] }).reflection?.id).toBe(
      8,
    );
  });

  it('excerpt: whole when short; cut at a word with an ellipsis when long', () => {
    expect(excerpt('  Calm.  ', 20)).toBe('Calm.');
    expect(excerpt('one two three four five six', 12)).toBe('one two…');
    expect(excerpt('x'.repeat(30), 12)).toBe(`${'x'.repeat(11)}…`);
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), fc.integer({ min: 2, max: 300 }), (text, max) => {
        const out = excerpt(text, max);
        expect(out.length).toBeLessThanOrEqual(Math.max(max, text.trim().length <= max ? max : 0));
        if (text.trim().length <= max) expect(out).toBe(text.trim());
        else expect(out.endsWith('…')).toBe(true);
      }),
    );
  });

  it('property: each fortnight practises no more days than it schedules, and rest days are never due', () => {
    const status = fc.constantFrom<TickStatus | null>('done', 'partial', null);
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 40 }), status, fc.boolean()), { maxLength: 80 }),
        fc.uniqueArray(fc.integer({ min: 0, max: 40 }), { maxLength: 10 }),
        (rows, rests) => {
          const b = brief({
            items: rows.map(([off, s, rest]) => item(addDays(TODAY, -off), { status: s, rest_day: rest })),
            restDays: rests.map((off) => addDays(TODAY, -off)),
          });
          const restSet = new Set(rests);
          for (const [f, lo, hi] of [
            [b.last, 0, BRIEF_DAYS - 1],
            [b.before, BRIEF_DAYS, 2 * BRIEF_DAYS - 1],
          ] as const) {
            expect(f.practised).toBeLessThanOrEqual(f.scheduled);
            expect(f.scheduled + f.restDays).toBeLessThanOrEqual(BRIEF_DAYS);
            // Every rest day in the fortnight is counted, from either source, once.
            const restDays = new Set<number>();
            for (let off = lo; off <= hi; off++)
              if (restSet.has(off) || rows.some(([o, , rest]) => o === off && rest)) restDays.add(off);
            expect(f.restDays).toBe(restDays.size);
          }
        },
      ),
    );
  });
});
