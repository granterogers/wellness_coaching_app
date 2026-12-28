import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DETAIL_WEEKS,
  FETCH_DAYS,
  RATE_DAYS,
  detailWindow,
  feed,
  fetchRanges,
  heatTotals,
  heatmap,
  moodAverageOf,
  moodSeries,
  practiceRates,
  programmeMarks,
  lastDetailDay,
  type Feeling,
  type ProgrammeSpan,
  type VoiceNote,
} from './clientDetail';
import { addDays, asLocalDate, daysBetween, isoDayOfWeek, type LocalDate } from './time';
import type { WeekItem } from './week';

const TODAY = asLocalDate('2026-12-16'); // a Wednesday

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

function feeling(id: number, day: LocalDate, mood: number, over: Partial<Feeling> = {}): Feeling {
  return {
    id,
    day,
    mood,
    note: null,
    createdAt: `${day}T09:00:00Z`,
    practiceType: 'yoga',
    titleEn: 'Sun salute',
    titleEs: 'Saludo al sol',
    ...over,
  };
}

describe('detailWindow and fetchRanges', () => {
  it('twelve weeks from a Monday to the client’s today', () => {
    const { from, to } = detailWindow(TODAY);
    expect(from).toBe('2026-09-28');
    expect(isoDayOfWeek(from)).toBe(1);
    expect(to).toBe(TODAY);
    expect(daysBetween(from, to)).toBe(7 * (DETAIL_WEEKS - 1) + 2);
  });

  it('cut into pieces week_items accepts, covering every day once', () => {
    const { from, to } = detailWindow(TODAY);
    const ranges = fetchRanges(from, to);
    expect(ranges[0]?.from).toBe(from);
    expect(ranges.at(-1)?.to).toBe(to);
    for (const [i, r] of ranges.entries()) {
      expect(daysBetween(r.from, r.to)).toBeLessThan(FETCH_DAYS);
      const next = ranges[i + 1];
      if (next) expect(next.from).toBe(addDays(r.to, 1));
    }
  });

  it('property: any window is covered exactly, in pieces of at most 31 days', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 400 }), (span) => {
        const from = asLocalDate('2026-01-01');
        const to = addDays(from, span);
        const ranges = fetchRanges(from, to);
        const days = ranges.flatMap((r) =>
          Array.from({ length: daysBetween(r.from, r.to) + 1 }, (_, i) => addDays(r.from, i)),
        );
        expect(days).toHaveLength(span + 1);
        expect(new Set(days).size).toBe(span + 1);
        expect(ranges.every((r) => daysBetween(r.from, r.to) <= 30)).toBe(true);
      }),
    );
  });
});

describe('heatmap', () => {
  it('twelve weeks of seven days; a day lights by the share done, rest and future apart', () => {
    const items = [
      item(TODAY, { status: 'done' }),
      item(TODAY, { item_id: 'i2', status: 'done' }),
      item(addDays(TODAY, -1), { status: 'done' }),
      item(addDays(TODAY, -1), { item_id: 'i2' }),
      item(addDays(TODAY, -2), { status: 'partial' }),
      item(addDays(TODAY, -2), { item_id: 'i2' }),
      item(addDays(TODAY, -3)),
      item(addDays(TODAY, -4), { rest_day: true }),
      item(addDays(TODAY, 1)),
    ];
    const map = heatmap(items, [addDays(TODAY, -6)], TODAY);
    expect(map).toHaveLength(DETAIL_WEEKS);
    expect(map.every((w) => w.length === 7)).toBe(true);
    const at = (d: LocalDate) => map.flat().find((c) => c.day === d);
    expect(at(TODAY)).toMatchObject({ kind: 'due', level: 3, done: 2, due: 2 });
    expect(at(addDays(TODAY, -1))).toMatchObject({ kind: 'due', level: 2 });
    expect(at(addDays(TODAY, -2))).toMatchObject({ kind: 'due', level: 1 });
    expect(at(addDays(TODAY, -3))).toMatchObject({ kind: 'due', level: 0 });
    expect(at(addDays(TODAY, -4))).toMatchObject({ kind: 'rest' });
    // A rest day with nothing due (no week_items row) still shows as rest.
    expect(at(addDays(TODAY, -6))).toMatchObject({ kind: 'rest' });
    expect(at(addDays(TODAY, -5))).toMatchObject({ kind: 'free' });
    expect(at(addDays(TODAY, 1))).toMatchObject({ kind: 'future' });
    expect(heatTotals(map)).toEqual({ practised: 3, scheduled: 4 });
  });

  it('property: one cell per day, Monday first, levels only on due days, within 0–3', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            offset: fc.integer({ min: -90, max: 6 }),
            status: fc.constantFrom<WeekItem['status']>(null, 'done', 'partial'),
            rest: fc.boolean(),
            slot: fc.constantFrom('a', 'b', 'c'),
          }),
          { maxLength: 60 },
        ),
        (rows) => {
          const items = rows.map((r) =>
            item(addDays(TODAY, r.offset), { item_id: r.slot, status: r.status, rest_day: r.rest }),
          );
          const map = heatmap(items, [], TODAY);
          const flat = map.flat();
          expect(flat).toHaveLength(DETAIL_WEEKS * 7);
          expect(flat[0]?.day).toBe(detailWindow(TODAY).from);
          for (const [i, c] of flat.entries()) {
            expect(isoDayOfWeek(c.day)).toBe((i % 7) + 1);
            if (c.kind !== 'due') expect(c.level).toBe(0);
            if (c.day > TODAY) expect(c.kind).toBe('future');
          }
          const t = heatTotals(map);
          expect(t.practised).toBeLessThanOrEqual(t.scheduled);
        },
      ),
    );
  });
});

describe('practiceRates', () => {
  it('per practice over the last 28 days, rest days left out, most due first', () => {
    const items = [
      ...Array.from({ length: 10 }, (_, i) =>
        item(addDays(TODAY, -i), { status: i < 6 ? 'done' : i < 8 ? 'partial' : null }),
      ),
      item(addDays(TODAY, -2), {
        practice_id: 'p2',
        item_id: 'i2',
        title_en: 'Breath',
        title_es: 'Respira',
        type: 'breathwork',
      }),
      item(addDays(TODAY, -3), {
        practice_id: 'p2',
        item_id: 'i2',
        title_en: 'Breath',
        title_es: 'Respira',
        type: 'breathwork',
        rest_day: true,
      }),
      // Outside the 28 days.
      item(addDays(TODAY, -RATE_DAYS), { status: 'done' }),
    ];
    const rates = practiceRates(items, [], TODAY, 'es');
    expect(rates.map((r) => [r.title, r.done, r.partial, r.due, r.percent])).toEqual([
      ['Saludo al sol', 6, 2, 10, 80],
      ['Respira', 0, 0, 1, 0],
    ]);
  });

  it('a rest day from rest_days alone leaves that day out too', () => {
    const rates = practiceRates([item(TODAY), item(addDays(TODAY, -1))], [TODAY], TODAY, 'en');
    expect(rates[0]?.due).toBe(1);
  });

  it('today, still open, counts a practice only once it is done or partly done', () => {
    const items = [
      item(addDays(TODAY, -1), { status: 'done' }),
      item(TODAY),
      item(TODAY, { practice_id: 'p2', item_id: 'i2', title_en: 'Breath', status: 'done' }),
      item(TODAY, { practice_id: 'p3', item_id: 'i3', title_en: 'Walk', status: 'partial' }),
    ];
    const rates = practiceRates(items, [], TODAY, 'en');
    expect(rates.map((r) => [r.practiceId, r.done, r.partial, r.due, r.percent])).toEqual([
      ['p2', 1, 0, 1, 100],
      ['p1', 1, 0, 1, 100],
      ['p3', 0, 1, 1, 100],
    ]);
  });

  it('nothing due yet today but an open practice: no figure for it', () => {
    expect(practiceRates([item(TODAY)], [], TODAY, 'en')).toEqual([]);
  });

  it('the percent is rounded to the nearest whole number: 1 of 6 is 17%, 2 of 3 is 67%', () => {
    const days = (n: number, done: number, id: string) =>
      Array.from({ length: n }, (_, i) =>
        item(addDays(TODAY, -(i + 1)), {
          practice_id: id,
          item_id: id,
          title_en: id,
          status: i < done ? 'done' : null,
        }),
      );
    const rates = practiceRates(
      [...days(6, 1, 'a'), ...days(3, 2, 'b'), ...days(8, 1, 'c')],
      [],
      TODAY,
      'en',
    );
    expect(Object.fromEntries(rates.map((r) => [r.practiceId, r.percent]))).toEqual({ a: 17, b: 67, c: 13 });
  });

  it("an ended link's last day is over, so a practice not done that day is due", () => {
    const rates = practiceRates(
      [item(TODAY), item(addDays(TODAY, -1), { status: 'done' })],
      [],
      TODAY,
      'en',
      false,
    );
    expect(rates[0]).toMatchObject({ due: 2, done: 1, percent: 50 });
  });
});

describe('programmeMarks', () => {
  const p = (over: Partial<ProgrammeSpan>): ProgrammeSpan => ({
    id: 'a',
    title: 'Steady',
    startsOn: asLocalDate('2026-10-05'),
    endsOn: asLocalDate('2027-01-02'),
    items: [],
    ...over,
  });
  const { from, to } = detailWindow(TODAY);

  it('a start and an item change inside the window; nothing outside it', () => {
    const marks = programmeMarks(
      [
        p({
          items: [
            { validFrom: asLocalDate('2026-10-05'), validTo: asLocalDate('2026-11-02') },
            { validFrom: asLocalDate('2026-11-02'), validTo: null },
          ],
        }),
        p({
          id: 'b',
          title: 'Before',
          startsOn: asLocalDate('2026-06-01'),
          endsOn: asLocalDate('2026-10-04'),
        }),
      ],
      from,
      to,
    );
    expect(marks).toEqual([
      { programmeId: 'a', day: '2026-10-05', kind: 'start', title: 'Steady' },
      { programmeId: 'a', day: '2026-11-02', kind: 'change', title: 'Steady' },
    ]);
  });

  it('a change on the start day is just the start', () => {
    const marks = programmeMarks(
      [p({ items: [{ validFrom: asLocalDate('2026-10-05'), validTo: null }] })],
      from,
      to,
    );
    expect(marks).toEqual([{ programmeId: 'a', day: '2026-10-05', kind: 'start', title: 'Steady' }]);
  });

  it('an item removed early marks the first day it no longer applies (valid_to is exclusive)', () => {
    const marks = programmeMarks(
      [p({ items: [{ validFrom: asLocalDate('2026-10-05'), validTo: asLocalDate('2026-12-02') }] })],
      from,
      to,
    );
    expect(marks.map((m) => [m.day, m.kind])).toEqual([
      ['2026-10-05', 'start'],
      ['2026-12-02', 'change'],
    ]);
  });

  it('an item that runs to the programme’s end marks only the end', () => {
    const marks = programmeMarks(
      [p({ items: [{ validFrom: asLocalDate('2026-10-05'), validTo: asLocalDate('2027-01-02') }] })],
      asLocalDate('2026-10-01'),
      asLocalDate('2027-01-10'),
    );
    expect(marks.map((m) => m.kind)).toEqual(['start', 'end']);
  });

  it('a programme ending the day before the next starts is one handover mark: the start', () => {
    const marks = programmeMarks(
      [
        p({
          id: 'x',
          title: 'Foundations',
          startsOn: asLocalDate('2026-09-01'),
          endsOn: asLocalDate('2026-11-15'),
        }),
        p({ id: 'y', startsOn: asLocalDate('2026-11-16'), endsOn: asLocalDate('2027-01-02') }),
        p({ id: 'z', title: 'Gap', startsOn: asLocalDate('2026-10-01'), endsOn: asLocalDate('2026-10-10') }),
      ],
      from,
      to,
    );
    expect(marks.map((m) => [m.day, m.kind, m.title])).toEqual([
      ['2026-10-01', 'start', 'Gap'],
      ['2026-10-10', 'end', 'Gap'],
      ['2026-11-16', 'start', 'Steady'],
    ]);
  });

  it('two programmes with one title ending and starting on one day: the start says it', () => {
    const marks = programmeMarks(
      [
        p({ id: 'x', startsOn: asLocalDate('2026-10-05'), endsOn: asLocalDate('2026-11-02') }),
        p({ id: 'y', startsOn: asLocalDate('2026-11-02'), endsOn: asLocalDate('2027-01-02') }),
      ],
      from,
      to,
    );
    expect(marks.filter((m) => m.day === '2026-11-02').map((m) => [m.programmeId, m.kind])).toEqual([
      ['y', 'start'],
    ]);
  });

  it('property: one version change inside a programme gives exactly one change mark, on that day', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 80 }), (offset) => {
        const startsOn = asLocalDate('2026-10-05');
        const endsOn = asLocalDate('2027-01-02');
        const day = addDays(startsOn, offset);
        const marks = programmeMarks(
          [
            p({
              startsOn,
              endsOn,
              items: [
                { validFrom: startsOn, validTo: day },
                { validFrom: day, validTo: null },
              ],
            }),
          ],
          startsOn,
          endsOn,
        );
        const changes = marks.filter((m) => m.kind === 'change');
        expect(changes.map((m) => m.day)).toEqual([day]);
      }),
    );
  });
});

describe('lastDetailDay', () => {
  it('today while coaching is open', () => {
    expect(lastDetailDay(TODAY, null, 'Europe/London')).toBe(TODAY);
  });

  it('for an ended link, the last local day before it ended', () => {
    // Ended at local midnight starting 2 Oct in Madrid (22:00 UTC on 1 Oct): the last day is 1 Oct.
    expect(lastDetailDay(TODAY, '2026-10-01T22:00:00Z', 'Europe/Madrid')).toBe('2026-10-01');
    expect(lastDetailDay(TODAY, '2026-10-01T22:00:00Z', 'UTC')).toBe('2026-10-01');
    expect(lastDetailDay(TODAY, '2026-10-01T23:00:00Z', 'UTC')).toBe('2026-10-01');
  });

  it('never later than today', () => {
    expect(lastDetailDay(TODAY, '2027-03-01T00:00:00Z', 'UTC')).toBe(TODAY);
  });
});

describe('mood', () => {
  it('a point per day with a feeling, averaged; the average weighs feelings, not days', () => {
    const { from, to } = detailWindow(TODAY);
    const points = moodSeries(
      [
        feeling(1, TODAY, 5),
        feeling(2, TODAY, 3),
        feeling(3, addDays(TODAY, -1), 2),
        feeling(4, addDays(from, -1), 1), // before the window
      ],
      from,
      to,
    );
    expect(points).toEqual([
      { day: addDays(TODAY, -1), mood: 2, count: 1 },
      { day: TODAY, mood: 4, count: 2 },
    ]);
    expect(moodAverageOf(points, addDays(TODAY, -6), TODAY)).toBeCloseTo(10 / 3);
    expect(moodAverageOf(points, addDays(TODAY, -30), addDays(TODAY, -20))).toBeNull();
  });
});

describe('feed', () => {
  const voice = (id: number, createdAt: string, over: Partial<VoiceNote> = {}): VoiceNote => ({
    id,
    createdAt,
    durationSec: 30,
    mimeType: 'audio/mp4',
    heard: false,
    feedbackId: null,
    ...over,
  });

  it('newest first, by the client’s local day; voice notes sit with their feeling', () => {
    const days = feed(
      {
        feelings: [feeling(1, TODAY, 4, { createdAt: '2026-12-16T08:00:00Z', note: 'Felt good' })],
        voiceNotes: [
          voice(10, '2026-12-16T08:01:00Z', { feedbackId: 1 }),
          voice(11, '2026-12-15T23:30:00Z'),
          voice(12, '2026-12-16T07:00:00Z', { feedbackId: 99, heard: true }), // its feeling isn't shown
        ],
        reflections: [
          {
            id: 5,
            weekStart: asLocalDate('2026-12-14'),
            mood: 3,
            text: 'Busy week',
            updatedAt: '2026-12-15T20:00:00Z',
          },
        ],
        restDays: [{ day: asLocalDate('2026-12-14'), createdAt: '2026-12-14T07:00:00Z' }],
      },
      'Europe/Madrid',
    );
    expect(days.map((d) => [d.day, d.events.map((e) => e.kind)])).toEqual([
      // 23:30 UTC on the 15th is the 16th in Madrid.
      ['2026-12-16', ['feeling', 'voice', 'voice']],
      ['2026-12-15', ['reflection']],
      ['2026-12-14', ['rest']],
    ]);
    const first = days[0]?.events[0];
    expect(first?.kind === 'feeling' && first.voice.map((v) => v.id)).toEqual([10]);
  });

  it('nothing sent: an empty feed', () => {
    expect(feed({ feelings: [], voiceNotes: [], reflections: [], restDays: [] }, 'UTC')).toEqual([]);
  });

  it('property: every event appears once, newest first', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 60 * 24 * 30 }), { maxLength: 30 }),
        fc.array(fc.integer({ min: 0, max: 60 * 24 * 30 }), { maxLength: 10 }),
        (feelingMins, voiceMins) => {
          const at = (m: number) => new Date(Date.parse('2026-11-16T00:00:00Z') + m * 60_000).toISOString();
          const feelings = feelingMins.map((m, i) => feeling(i + 1, TODAY, 3, { createdAt: at(m) }));
          const voiceNotes = voiceMins.map((m, i) => voice(1000 + i, at(m)));
          const days = feed({ feelings, voiceNotes, reflections: [], restDays: [] }, 'Europe/London');
          const events = days.flatMap((d) => d.events);
          expect(events).toHaveLength(feelings.length + voiceNotes.length);
          for (let i = 1; i < events.length; i++)
            expect(Date.parse(events[i - 1]?.at ?? '')).toBeGreaterThanOrEqual(
              Date.parse(events[i]?.at ?? ''),
            );
          expect(new Set(days.map((d) => d.day)).size).toBe(days.length);
        },
      ),
    );
  });
});
