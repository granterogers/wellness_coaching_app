import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { addDays, asLocalDate, isoDayOfWeek, isoWeekStart, type LocalDate } from './time';
import {
  CADENCES,
  TIMES_OF_DAY,
  consistency,
  dueItems,
  type Schedule,
  type ScheduleItem,
  type ScheduleProgramme,
} from './cadence';

const d = asLocalDate;
function must<T>(x: T | undefined): T {
  if (x === undefined) throw new Error('missing fixture');
  return x;
}

// The worked example supabase/tests/020_today.sql also checks. Week of Monday 2 November 2026; the
// programme starts on the Tuesday. i4 (twice a week) changes version on Friday; ticks of the old
// version still count that week; ticks of the same practice in another programme, or in another
// item running alongside (ix, Tuesdays), don't. An earlier
// programme ended on the Monday; a draft never shows.
const programme: ScheduleProgramme = {
  id: 'p',
  status: 'active',
  startsOn: d('2026-11-03'),
  endsOn: d('2026-11-30'),
};
const earlier: ScheduleProgramme = {
  id: 'e',
  status: 'ended',
  startsOn: d('2026-11-01'),
  endsOn: d('2026-11-02'),
};
const draft: ScheduleProgramme = {
  id: 'q',
  status: 'draft',
  startsOn: d('2026-11-03'),
  endsOn: d('2026-11-30'),
};
const base = { programmeId: 'p', daysOfWeek: null, timesPerWeek: null, validTo: null } as const;
const items: ScheduleItem[] = [
  {
    ...base,
    id: 'i0',
    practiceId: 'x5',
    cadence: 'specific_days',
    daysOfWeek: [7],
    timeOfDay: 'morning',
    sortOrder: 1,
    validFrom: d('2026-11-03'),
  },
  {
    ...base,
    id: 'i1',
    practiceId: 'x1',
    cadence: 'daily',
    timeOfDay: 'morning',
    sortOrder: 1,
    validFrom: d('2026-11-03'),
  },
  {
    ...base,
    id: 'i2',
    practiceId: 'x2',
    cadence: 'weekdays',
    timeOfDay: 'evening',
    sortOrder: 1,
    validFrom: d('2026-11-03'),
  },
  {
    ...base,
    id: 'i3',
    practiceId: 'x3',
    cadence: 'specific_days',
    daysOfWeek: [1, 3, 5],
    timeOfDay: 'afternoon',
    sortOrder: 1,
    validFrom: d('2026-11-03'),
  },
  {
    ...base,
    id: 'i4a',
    practiceId: 'x4',
    cadence: 'times_per_week',
    timesPerWeek: 2,
    timeOfDay: 'anytime',
    sortOrder: 1,
    validFrom: d('2026-11-03'),
    validTo: d('2026-11-06'),
  },
  {
    ...base,
    id: 'i4b',
    practiceId: 'x4',
    cadence: 'times_per_week',
    timesPerWeek: 2,
    timeOfDay: 'anytime',
    sortOrder: 2,
    validFrom: d('2026-11-06'),
  },
  {
    ...base,
    id: 'ix',
    practiceId: 'x4',
    cadence: 'specific_days',
    daysOfWeek: [2],
    timeOfDay: 'anytime',
    sortOrder: 3,
    validFrom: d('2026-11-03'),
  },
  {
    ...base,
    id: 'e4',
    programmeId: 'e',
    practiceId: 'x4',
    cadence: 'daily',
    timeOfDay: 'morning',
    sortOrder: 1,
    validFrom: d('2026-11-01'),
  },
  {
    ...base,
    id: 'q1',
    programmeId: 'q',
    practiceId: 'x1',
    cadence: 'daily',
    timeOfDay: 'morning',
    sortOrder: 1,
    validFrom: d('2026-11-03'),
  },
];
const example: Schedule = {
  programmes: [programme, earlier, draft],
  items,
  ticks: [
    { itemId: 'e4', scheduledFor: d('2026-11-02') },
    { itemId: 'i1', scheduledFor: d('2026-11-03') },
    { itemId: 'i4a', scheduledFor: d('2026-11-03') },
    { itemId: 'ix', scheduledFor: d('2026-11-03') },
    { itemId: 'i0', scheduledFor: d('2026-11-04') }, // the Sundays practice, done on a Wednesday
    { itemId: 'i1', scheduledFor: d('2026-11-05') },
    { itemId: 'i4b', scheduledFor: d('2026-11-06') },
    { itemId: 'i4b', scheduledFor: d('2026-11-08') }, // a third, past the two asked for
  ],
};
const ids = (s: Schedule, day: string, includeEnded = false) =>
  dueItems(s, d(day), includeEnded).map((i) => i.id);

describe('dueItems: the worked example', () => {
  it('lists each day morning → evening and follows every cadence', () => {
    expect(ids(example, '2026-11-02')).toEqual([]); // before it starts; the ended one doesn't show
    expect(ids(example, '2026-11-03')).toEqual(['i1', 'i2', 'i4a', 'ix']);
    expect(ids(example, '2026-11-04')).toEqual(['i1', 'i3', 'i2', 'i4a']);
    expect(ids(example, '2026-11-05')).toEqual(['i1', 'i2', 'i4a']); // one of two so far
    expect(ids(example, '2026-11-06')).toEqual(['i1', 'i3', 'i2', 'i4b']); // ticked today, so it stays
    expect(ids(example, '2026-11-07')).toEqual(['i1']); // twice already this week
    expect(ids(example, '2026-11-08')).toEqual(['i0', 'i1', 'i4b']); // ties by id; past the quota but ticked
    expect(ids(example, '2026-11-09')).toEqual(['i1', 'i3', 'i2', 'i4b']); // a new week
    expect(ids(example, '2026-12-01')).toEqual([]); // after it ends
  });

  it('leaves out drafts, and ended programmes unless asked', () => {
    const ended = { ...example, programmes: [{ ...programme, status: 'ended' as const }, earlier, draft] };
    const drafted = { ...example, programmes: [{ ...programme, status: 'draft' as const }, earlier, draft] };
    expect(ids(example, '2026-11-02', true)).toEqual(['e4']);
    expect(ids(ended, '2026-11-03')).toEqual([]);
    expect(ids(ended, '2026-11-03', true)).toEqual(['i1', 'i2', 'i4a', 'ix']);
    expect(ids(drafted, '2026-11-03', true)).toEqual([]);
    expect(ids({ ...example, programmes: [] }, '2026-11-03')).toEqual([]);
  });

  it('treats missing cadence details as never due', () => {
    const odd: Schedule = {
      programmes: [programme],
      items: [
        { ...must(items[3]), daysOfWeek: null },
        { ...must(items[5]), timesPerWeek: null },
      ],
      ticks: [],
    };
    expect(ids(odd, '2026-11-06')).toEqual([]);
  });
});

describe('consistency: the worked example', () => {
  it('counts practised of scheduled days, rest days left out', () => {
    // Scheduled: Mon (the ended programme) to Fri and Sun; Sat is a rest day. Practised: all of them,
    // Wednesday by a tick on an item that wasn't due that day.
    expect(consistency(example, new Set([d('2026-11-07')]), d('2026-11-02'), d('2026-11-08'))).toEqual({
      practisedDays: 6,
      scheduledDays: 6,
    });
    expect(consistency(example, new Set(), d('2026-10-31'), d('2026-10-31'))).toEqual({
      practisedDays: 0,
      scheduledDays: 0,
    });
  });

  it('refuses a backwards or over-long range', () => {
    expect(() => consistency(example, new Set(), d('2026-11-08'), d('2026-11-02'))).toThrow(RangeError);
    expect(() => consistency(example, new Set(), d('2026-08-09'), d('2026-11-08'))).toThrow(RangeError);
    expect(() => consistency(example, new Set(), d('2026-08-10'), d('2026-11-08'))).not.toThrow();
  });
});

// Property tests over random schedules.
const arbDay = fc.integer({ min: 0, max: 60 }).map((n) => addDays(d('2026-10-26'), n));
const arbItem = (n: number) =>
  fc
    .record({
      cadence: fc.constantFrom(...CADENCES),
      daysOfWeek: fc.uniqueArray(fc.integer({ min: 1, max: 7 }), { minLength: 1, maxLength: 7 }),
      timesPerWeek: fc.integer({ min: 1, max: 7 }),
      timeOfDay: fc.constantFrom(...TIMES_OF_DAY),
      sortOrder: fc.integer({ min: 0, max: 5 }),
      practice: fc.integer({ min: 0, max: 2 }),
      validFrom: arbDay,
      length: fc.option(fc.integer({ min: 1, max: 30 }), { nil: null }),
    })
    .map((r): ScheduleItem => ({
      id: `i${n}`,
      programmeId: 'p',
      practiceId: `x${r.practice}`,
      cadence: r.cadence,
      daysOfWeek: r.daysOfWeek,
      timesPerWeek: r.timesPerWeek,
      timeOfDay: r.timeOfDay,
      sortOrder: r.sortOrder,
      validFrom: r.validFrom,
      validTo: r.length === null ? null : addDays(r.validFrom, r.length),
    }));
const arbSchedule = fc
  .tuple(
    fc.array(fc.nat(), { minLength: 1, maxLength: 6 }),
    arbDay,
    fc.integer({ min: 0, max: 50 }),
    fc.constantFrom<ScheduleProgramme['status']>('active', 'active', 'ended', 'draft'),
  )
  .chain(([slots, startsOn, length, status]) =>
    fc.tuple(...slots.map((_, n) => arbItem(n))).chain((its) =>
      fc
        .array(fc.record({ item: fc.constantFrom(...its.map((i) => i.id)), day: arbDay }), { maxLength: 30 })
        .map((raw): Schedule => {
          const seen = new Set<string>();
          const ticks = raw
            .filter((t) => !seen.has(`${t.item}|${t.day}`) && seen.add(`${t.item}|${t.day}`))
            .map((t) => ({ itemId: t.item, scheduledFor: t.day }));
          return {
            programmes: [{ id: 'p', status, startsOn, endsOn: addDays(startsOn, length) }],
            items: its,
            ticks,
          };
        }),
    ),
  );

describe('dueItems: properties', () => {
  it('only lists items whose programme and version are live that day, sorted', () => {
    fc.assert(
      fc.property(arbSchedule, arbDay, (s, day) => {
        const due = dueItems(s, day);
        const p = must(s.programmes[0]);
        for (const i of due) {
          expect(p.status).toBe('active');
          expect(day >= p.startsOn && day <= p.endsOn).toBe(true);
          expect(day >= i.validFrom && (i.validTo === null || day < i.validTo)).toBe(true);
          if (i.cadence === 'weekdays') expect(isoDayOfWeek(day)).toBeLessThanOrEqual(5);
          if (i.cadence === 'specific_days') expect(i.daysOfWeek).toContain(isoDayOfWeek(day));
        }
        for (let n = 1; n < due.length; n++) {
          const [a, b] = [must(due[n - 1]), must(due[n])];
          const key = (x: ScheduleItem) => TIMES_OF_DAY.indexOf(x.timeOfDay) * 100 + x.sortOrder;
          expect(key(a)).toBeLessThanOrEqual(key(b));
        }
      }),
    );
  });

  it('a practice ticked today is still listed today', () => {
    fc.assert(
      fc.property(arbSchedule, (s) => {
        for (const t of s.ticks) {
          const item = must(s.items.find((i) => i.id === t.itemId));
          const p = must(s.programmes[0]);
          const live =
            p.status === 'active' &&
            t.scheduledFor >= p.startsOn &&
            t.scheduledFor <= p.endsOn &&
            t.scheduledFor >= item.validFrom &&
            (item.validTo === null || t.scheduledFor < item.validTo);
          if (live && item.cadence === 'times_per_week')
            expect(dueItems(s, t.scheduledFor).map((i) => i.id)).toContain(item.id);
        }
      }),
    );
  });

  it('lists every item that should be there', () => {
    fc.assert(
      fc.property(arbSchedule, arbDay, (s, day) => {
        const p = must(s.programmes[0]);
        const listed = new Set(dueItems(s, day).map((i) => i.id));
        const dow = isoDayOfWeek(day);
        const weekTicks = (practiceId: string) =>
          s.ticks.filter(
            (t) =>
              t.scheduledFor >= isoWeekStart(day) &&
              t.scheduledFor < day &&
              s.items.some((i) => i.id === t.itemId && i.practiceId === practiceId),
          ).length;
        for (const i of s.items) {
          const on =
            p.status === 'active' &&
            day >= p.startsOn &&
            day <= p.endsOn &&
            day >= i.validFrom &&
            (i.validTo === null || day < i.validTo);
          const due =
            i.cadence === 'daily' ||
            (i.cadence === 'weekdays' && dow <= 5) ||
            (i.cadence === 'specific_days' && (i.daysOfWeek ?? []).includes(dow)) ||
            (i.cadence === 'times_per_week' && weekTicks(i.practiceId) === 0);
          if (on && due) expect(listed.has(i.id)).toBe(true);
          if (!on) expect(listed.has(i.id)).toBe(false);
        }
      }),
    );
  });

  it('times_per_week stops being offered once the week has enough ticks', () => {
    fc.assert(
      fc.property(arbSchedule, arbDay, (s, day) => {
        for (const i of dueItems(s, day).filter((x) => x.cadence === 'times_per_week')) {
          // Its own versions: same practice, and either itself or never running at the same time.
          const sameTime = (a: ScheduleItem, b: ScheduleItem) =>
            (b.validTo === null || a.validFrom < b.validTo) &&
            (a.validTo === null || b.validFrom < a.validTo);
          const slot = new Set(
            s.items
              .filter((x) => x.practiceId === i.practiceId && (x.id === i.id || !sameTime(x, i)))
              .map((x) => x.id),
          );
          const before = s.ticks.filter(
            (t) => slot.has(t.itemId) && t.scheduledFor >= isoWeekStart(day) && t.scheduledFor < day,
          ).length;
          const today = s.ticks.some((t) => t.itemId === i.id && t.scheduledFor === day);
          expect(today || before < (i.timesPerWeek ?? 0)).toBe(true);
        }
      }),
    );
  });
});

describe('consistency: properties', () => {
  it('never practises more days than were scheduled, and rest days only lower the count', () => {
    fc.assert(
      fc.property(
        arbSchedule,
        arbDay,
        fc.integer({ min: 0, max: 30 }),
        fc.array(arbDay),
        (s, from, len, rest) => {
          const to = addDays(from, len);
          const all = consistency(s, new Set(), from, to);
          const rested = consistency(s, new Set<LocalDate>(rest), from, to);
          expect(all.practisedDays).toBeLessThanOrEqual(all.scheduledDays);
          expect(all.scheduledDays).toBeLessThanOrEqual(len + 1);
          expect(rested.scheduledDays).toBeLessThanOrEqual(all.scheduledDays);
          expect(rested.practisedDays).toBeLessThanOrEqual(all.practisedDays);
        },
      ),
    );
  });

  it('adds up over adjacent ranges', () => {
    fc.assert(
      fc.property(
        arbSchedule,
        arbDay,
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 1, max: 20 }),
        (s, from, a, b) => {
          const mid = addDays(from, a);
          const whole = consistency(s, new Set(), from, addDays(mid, b));
          const left = consistency(s, new Set(), from, mid);
          const right = consistency(s, new Set(), addDays(mid, 1), addDays(mid, b));
          expect(whole.scheduledDays).toBe(left.scheduledDays + right.scheduledDays);
          expect(whole.practisedDays).toBe(left.practisedDays + right.practisedDays);
        },
      ),
    );
  });
});
