import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ScheduleItem, ScheduleProgramme } from './cadence';
import { CADENCES, TIMES_OF_DAY } from './cadence';
import {
  PROGRAMME_MAX_DAYS,
  checkItem,
  checkProgramme,
  startBlock,
  editorItems,
  emptyItem,
  isStarted,
  itemDraftOf,
  itemRowOf,
  latestToday,
  newItemFrom,
  nextProgrammeStart,
  nextSortOrder,
  reorder,
  sameItem,
  type ItemDraft,
} from './programme';
import { addDays, asLocalDate, localDateIn, type LocalDate } from './time';

const d = asLocalDate;
const T = d('2027-01-10');

function item(over: Partial<ScheduleItem> & { id: string }): ScheduleItem {
  return {
    programmeId: 'p1',
    practiceId: 'pr1',
    cadence: 'daily',
    daysOfWeek: null,
    timesPerWeek: null,
    timeOfDay: 'anytime',
    sortOrder: 0,
    validFrom: d('2027-01-01'),
    validTo: null,
    ...over,
  };
}

const live: ScheduleProgramme = {
  id: 'p1',
  status: 'active',
  startsOn: d('2027-01-01'),
  endsOn: d('2027-03-01'),
};
const draft: ScheduleProgramme = { ...live, status: 'draft' };

describe('latestToday', () => {
  it('is never before the date anywhere on earth', () => {
    const zones = [
      'Pacific/Pago_Pago',
      'America/Los_Angeles',
      'Europe/London',
      'Asia/Kolkata',
      'Pacific/Kiritimati',
    ];
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('2020-01-01T00:00:00Z'),
          max: new Date('2035-12-31T23:59:59Z'),
          noInvalidDate: true,
        }),
        fc.constantFrom(...zones),
        (now, zone) => {
          const local = localDateIn(now, zone);
          const latest = latestToday(now);
          expect(local <= latest).toBe(true);
          // And at most two days ahead of anyone's date (UTC-11 to UTC+14).
          expect(addDays(local, 2) >= latest).toBe(true);
        },
      ),
    );
  });

  it('is the date at UTC+14', () => {
    expect(latestToday(new Date('2027-01-10T09:59:00Z'))).toBe('2027-01-10');
    expect(latestToday(new Date('2027-01-10T10:00:00Z'))).toBe('2027-01-11');
  });
});

describe('isStarted', () => {
  it('follows the guard: a live item from a day that has begun', () => {
    expect(isStarted(item({ id: 'a', validFrom: T }), live, T)).toBe(true);
    expect(isStarted(item({ id: 'a', validFrom: addDays(T, 1) }), live, T)).toBe(false);
    expect(isStarted(item({ id: 'a', validFrom: d('2026-01-01') }), draft, T)).toBe(false);
    expect(isStarted(item({ id: 'a', validFrom: T }), { status: 'ended' }, T)).toBe(true);
  });
});

describe('editorItems', () => {
  const items = [
    item({ id: 'old', sortOrder: 0, validTo: addDays(T, 1) }), // changed today
    item({ id: 'new', sortOrder: 0, validFrom: addDays(T, 1) }), // its successor
    item({ id: 'gone', sortOrder: 1, validTo: d('2027-01-05') }), // ended before
    item({ id: 'later', sortOrder: 2, validTo: addDays(T, 2) }), // planned end
    item({ id: 'b', sortOrder: 1 }),
    item({ id: 'other', programmeId: 'p2' }),
  ];

  it('shows the versions still running after today, in order', () => {
    expect(editorItems(items, live, T).map((i) => i.id)).toEqual(['new', 'b', 'later']);
  });

  it('shows every item of a draft', () => {
    expect(editorItems(items, draft, T).map((i) => i.id)).toEqual(['old', 'new', 'b', 'gone', 'later']);
  });

  it('in a live programme, shows exactly the versions running past tomorrow, in place order', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            sortOrder: fc.integer({ min: 0, max: 5 }),
            from: fc.integer({ min: -20, max: 5 }),
            to: fc.option(fc.integer({ min: 1, max: 30 }), { nil: null }),
            other: fc.boolean(),
          }),
          { maxLength: 12 },
        ),
        (rows) => {
          const all = rows.map((r, n) =>
            item({
              id: `i${String(n).padStart(2, '0')}`,
              programmeId: r.other ? 'p2' : 'p1',
              sortOrder: r.sortOrder,
              validFrom: addDays(T, r.from),
              validTo: r.to === null ? null : addDays(T, r.from + r.to),
            }),
          );
          const shown = editorItems(all, live, T);
          const expected = all.filter(
            (i) => i.programmeId === 'p1' && (i.validTo === null || i.validTo > addDays(T, 1)),
          );
          expect(new Set(shown.map((i) => i.id))).toEqual(new Set(expected.map((i) => i.id)));
          for (let n = 1; n < shown.length; n++)
            expect((shown[n - 1]?.sortOrder ?? 0) <= (shown[n]?.sortOrder ?? 0)).toBe(true);
        },
      ),
    );
  });

  it('breaks ties by start, then id', () => {
    const tied = [item({ id: 'z', validFrom: d('2027-01-02') }), item({ id: 'y' }), item({ id: 'x' })];
    expect(editorItems(tied, draft, T).map((i) => i.id)).toEqual(['x', 'y', 'z']);
  });
});

describe('newItemFrom', () => {
  it('starts a draft item on the draft’s start', () => {
    expect(newItemFrom(draft, T)).toBe('2027-01-01');
  });
  it('starts a live item today, or on the start if later', () => {
    expect(newItemFrom(live, T)).toBe(T);
    expect(newItemFrom({ ...live, startsOn: d('2027-02-01') }, T)).toBe('2027-02-01');
  });
  it('has no start once the programme is over or ended', () => {
    expect(newItemFrom({ ...live, endsOn: d('2027-01-09') }, T)).toBeNull();
    expect(newItemFrom({ ...live, endsOn: T }, T)).toBe(T);
    expect(newItemFrom({ ...live, status: 'ended' }, T)).toBeNull();
  });
});

describe('item drafts', () => {
  it('checks the practice and what the cadence needs', () => {
    expect(checkItem(emptyItem())).toEqual({ practice: 'practice' });
    const ok: ItemDraft = { ...emptyItem(), practiceId: 'pr1' };
    expect(checkItem(ok)).toEqual({});
    expect(checkItem({ ...ok, cadence: 'specific_days', days: [] })).toEqual({ days: 'days' });
    expect(checkItem({ ...ok, cadence: 'specific_days', days: [0, 8] })).toEqual({ days: 'days' });
    expect(checkItem({ ...ok, cadence: 'specific_days', days: [3] })).toEqual({});
    expect(checkItem({ ...ok, cadence: 'times_per_week', timesPerWeek: 0 })).toEqual({ times: 'times' });
    expect(checkItem({ ...ok, cadence: 'times_per_week', timesPerWeek: 8 })).toEqual({ times: 'times' });
    expect(checkItem({ ...ok, cadence: 'times_per_week', timesPerWeek: 2.5 })).toEqual({ times: 'times' });
    expect(checkItem({ ...ok, cadence: 'times_per_week', timesPerWeek: 7 })).toEqual({});
    // Days left from another cadence don't matter.
    expect(checkItem({ ...ok, cadence: 'daily', days: [], timesPerWeek: 0 })).toEqual({});
  });

  it('writes only what the cadence uses, with days sorted once each', () => {
    const base: ItemDraft = {
      practiceId: 'pr1',
      cadence: 'specific_days',
      days: [5, 1, 5, 9],
      timesPerWeek: 4,
      timeOfDay: 'morning',
    };
    expect(itemRowOf(base)).toEqual({
      practice_id: 'pr1',
      cadence: 'specific_days',
      days_of_week: [1, 5],
      times_per_week: null,
      time_of_day: 'morning',
    });
    expect(itemRowOf({ ...base, cadence: 'times_per_week' })).toMatchObject({
      days_of_week: null,
      times_per_week: 4,
    });
    expect(itemRowOf({ ...base, cadence: 'weekdays' })).toMatchObject({
      days_of_week: null,
      times_per_week: null,
    });
  });

  it('round-trips an item and compares what would be saved', () => {
    const it1 = item({ id: 'a', cadence: 'specific_days', daysOfWeek: [2, 4], timeOfDay: 'evening' });
    const draft1 = itemDraftOf(it1);
    expect(draft1).toEqual({
      practiceId: 'pr1',
      cadence: 'specific_days',
      days: [2, 4],
      timesPerWeek: 3,
      timeOfDay: 'evening',
    });
    expect(sameItem(draft1, { ...draft1, days: [4, 2], timesPerWeek: 6 })).toBe(true);
    expect(sameItem(draft1, { ...draft1, days: [4] })).toBe(false);
    expect(itemDraftOf(item({ id: 'b', cadence: 'times_per_week', timesPerWeek: 5 })).timesPerWeek).toBe(5);
  });

  it('property: a checked draft makes a row the table accepts', () => {
    fc.assert(
      fc.property(
        fc.record({
          practiceId: fc.constantFrom('', 'pr1'),
          cadence: fc.constantFrom(...CADENCES),
          days: fc.array(fc.integer({ min: -1, max: 9 }), { maxLength: 10 }),
          timesPerWeek: fc.oneof(fc.integer({ min: -1, max: 9 }), fc.double({ noNaN: true })),
          timeOfDay: fc.constantFrom(...TIMES_OF_DAY),
        }),
        (draftN) => {
          if (Object.keys(checkItem(draftN)).length > 0) return;
          const row = itemRowOf(draftN);
          expect(row.practice_id).not.toBe('');
          // The table's checks: days iff specific days (1–7 entries, each 1–7); times iff per week.
          expect(row.cadence === 'specific_days').toBe(row.days_of_week !== null);
          expect(row.cadence === 'times_per_week').toBe(row.times_per_week !== null);
          if (row.days_of_week) {
            expect(row.days_of_week.length).toBeGreaterThanOrEqual(1);
            expect(row.days_of_week.length).toBeLessThanOrEqual(7);
            expect(row.days_of_week.every((n) => Number.isInteger(n) && n >= 1 && n <= 7)).toBe(true);
            expect(new Set(row.days_of_week).size).toBe(row.days_of_week.length);
          }
          if (row.times_per_week !== null) {
            expect(Number.isInteger(row.times_per_week)).toBe(true);
            expect(row.times_per_week).toBeGreaterThanOrEqual(1);
            expect(row.times_per_week).toBeLessThanOrEqual(7);
          }
        },
      ),
    );
  });
});

describe('reorder', () => {
  const list = [
    { id: 'a', sortOrder: 0 },
    { id: 'b', sortOrder: 1 },
    { id: 'c', sortOrder: 5 },
  ];

  it('moves an item and renumbers only what changes', () => {
    const moved = reorder(list, 2, 0);
    expect(moved.order.map((i) => i.id)).toEqual(['c', 'a', 'b']);
    expect(moved.updates).toEqual([
      { id: 'c', sortOrder: 0 },
      { id: 'a', sortOrder: 1 },
      { id: 'b', sortOrder: 2 },
    ]);
    expect(reorder(list, 0, 1).updates).toEqual([
      { id: 'b', sortOrder: 0 },
      { id: 'a', sortOrder: 1 },
      { id: 'c', sortOrder: 2 },
    ]);
  });

  it('does nothing for a move out of range or in place', () => {
    for (const [from, to] of [
      [0, 0],
      [-1, 0],
      [0, 3],
      [3, 0],
      [0, -1],
    ] as const)
      expect(reorder(list, from, to)).toEqual({ order: list, updates: [] });
  });

  it('property: a move keeps every item once, puts it where asked, and the numbers follow the order', () => {
    fc.assert(
      fc.property(
        fc
          .uniqueArray(fc.string({ minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 8 })
          .chain((ids) =>
            fc.tuple(
              fc.constant(ids),
              fc.array(fc.integer({ min: 0, max: 20 }), { minLength: ids.length, maxLength: ids.length }),
              fc.nat(ids.length - 1),
              fc.nat(ids.length - 1),
            ),
          ),
        ([ids, orders, from, to]) => {
          const items = ids.map((id, i) => ({ id, sortOrder: orders[i] ?? 0 }));
          const { order, updates } = reorder(items, from, to);
          expect([...order.map((i) => i.id)].sort()).toEqual([...ids].sort());
          if (from !== to) {
            expect(order[to]?.id).toBe(ids[from]);
            const after = new Map(items.map((i) => [i.id, i.sortOrder]));
            for (const u of updates) after.set(u.id, u.sortOrder);
            expect(order.map((i) => after.get(i.id))).toEqual(order.map((_, i) => i));
          } else expect(updates).toEqual([]);
        },
      ),
    );
  });

  it('adds at the end', () => {
    expect(nextSortOrder([])).toBe(0);
    expect(nextSortOrder(list)).toBe(6);
  });
});

describe('nextProgrammeStart', () => {
  const today = asLocalDate('2026-12-28');
  it('the day after the live programme ends', () => {
    expect(nextProgrammeStart({ endsOn: asLocalDate('2027-01-31') }, today)).toBe('2027-02-01');
  });
  it('today with no live programme', () => {
    expect(nextProgrammeStart(undefined, today)).toBe(today);
    expect(nextProgrammeStart(null, today)).toBe(today);
  });
  it('today when the live one ended before today, and tomorrow when it ends today', () => {
    expect(nextProgrammeStart({ endsOn: asLocalDate('2026-12-20') }, today)).toBe(today);
    expect(nextProgrammeStart({ endsOn: asLocalDate('2026-12-27') }, today)).toBe(today);
    expect(nextProgrammeStart({ endsOn: today }, today)).toBe('2026-12-29');
  });
});

describe('checkProgramme', () => {
  const ok = { title: 'Calm', startsOn: '2027-01-10', endsOn: '2027-03-10' };

  it('accepts a valid programme', () => {
    expect(checkProgramme(ok, null, T, T)).toEqual({});
  });

  it('needs a title within the limit', () => {
    expect(checkProgramme({ ...ok, title: '  ' }, null, T, T)).toEqual({ title: 'required' });
    expect(checkProgramme({ ...ok, title: 'x'.repeat(121) }, null, T, T)).toEqual({ title: 'tooLong' });
    expect(checkProgramme({ ...ok, title: '🌿'.repeat(120) }, null, T, T)).toEqual({});
  });

  it('needs real dates, in order, within a year and a day', () => {
    expect(checkProgramme({ ...ok, startsOn: '' }, null, T, T)).toEqual({ startsOn: 'date' });
    expect(checkProgramme({ ...ok, endsOn: '2027-02-30' }, null, T, T)).toEqual({ endsOn: 'date' });
    expect(checkProgramme({ ...ok, endsOn: '2027-01-09' }, null, T, T)).toEqual({ endsOn: 'beforeStart' });
    expect(checkProgramme({ ...ok, endsOn: '2027-01-10' }, null, T, T)).toEqual({});
    const last: LocalDate = addDays(d('2027-01-10'), PROGRAMME_MAX_DAYS);
    expect(checkProgramme({ ...ok, endsOn: last }, null, T, T)).toEqual({});
    expect(checkProgramme({ ...ok, endsOn: addDays(last, 1) }, null, T, T)).toEqual({
      endsOn: 'tooLongSpan',
    });
  });

  it('keeps a live programme from ending before today', () => {
    const past = { ...ok, startsOn: '2027-01-01', endsOn: '2027-01-09' };
    expect(
      checkProgramme(past, { status: 'active', startsOn: d('2027-01-01'), endsOn: d('2027-03-01') }, T, T),
    ).toEqual({
      endsOn: 'past',
    });
    expect(
      checkProgramme(past, { status: 'draft', startsOn: d('2027-01-01'), endsOn: d('2027-03-01') }, T, T),
    ).toEqual({});
    expect(
      checkProgramme(
        { ...past, endsOn: T },
        { status: 'active', startsOn: d('2027-01-01'), endsOn: d('2027-03-01') },
        T,
        T,
      ),
    ).toEqual({});
  });

  it('lets a live programme past its end keep that end while its title changes', () => {
    const over = { status: 'active' as const, startsOn: d('2027-01-01'), endsOn: d('2027-01-09') };
    expect(checkProgramme({ ...ok, startsOn: '2027-01-01', endsOn: '2027-01-09' }, over, T, T)).toEqual({});
    expect(checkProgramme({ ...ok, startsOn: '2027-01-01', endsOn: '2027-01-08' }, over, T, T)).toEqual({
      endsOn: 'past',
    });
  });

  it("moves a live programme's start only to the client's today or later", () => {
    const live = { status: 'active' as const, startsOn: d('2027-01-20'), endsOn: d('2027-03-01') };
    const today = d('2027-01-09');
    expect(checkProgramme({ ...ok, startsOn: '2027-01-08' }, live, T, today)).toEqual({
      startsOn: 'startPast',
    });
    expect(checkProgramme({ ...ok, startsOn: today }, live, T, today)).toEqual({});
    expect(checkProgramme({ ...ok, startsOn: '2027-01-08' }, { ...live, status: 'draft' }, T, today)).toEqual(
      {},
    );
    // A start already in the past that isn't moved stays as it is.
    expect(
      checkProgramme({ ...ok, startsOn: '2027-01-01' }, { ...live, startsOn: d('2027-01-01') }, T, today),
    ).toEqual({});
  });
});

describe('startBlock', () => {
  const draft = { startsOn: d('2027-01-10'), endsOn: d('2027-03-10') };

  it("starts a draft with practices, from the client's today, not over", () => {
    expect(startBlock(draft, 2, d('2027-01-10'), T)).toBeNull();
  });

  it('says why not', () => {
    expect(startBlock(draft, 0, d('2027-01-10'), T)).toBe('empty');
    expect(startBlock(draft, 2, d('2027-01-11'), T)).toBe('startPast');
    expect(startBlock({ ...draft, endsOn: d('2027-01-09') }, 2, d('2027-01-09'), T)).toBe('over');
    expect(startBlock({ ...draft, endsOn: T }, 2, d('2027-01-10'), T)).toBeNull();
  });
});
