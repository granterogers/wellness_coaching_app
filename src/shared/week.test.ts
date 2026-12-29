import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { QueuedWrite } from './queue';
import { addDays, asLocalDate, type LocalDate } from './time';
import {
  applyWeekSent,
  GAP_DAYS,
  gapToCheck,
  percentOf,
  reflectionOpen,
  reflectionView,
  weekDays,
  weekView,
  welcomeBack,
  type WeekItem,
} from './week';

// The week of Monday 2 November 2026; "today" is the Wednesday unless a test says otherwise.
const mon = asLocalDate('2026-11-02');
const wed = addDays(mon, 2);
const item = (day: LocalDate, practice: string, over: Partial<WeekItem> = {}): WeekItem => ({
  day,
  item_id: `i-${practice}`,
  practice_id: `p-${practice}`,
  type: 'yoga',
  title_en: `Yoga ${practice}`,
  title_es: `Yoga ${practice} (es)`,
  time_of_day: 'morning',
  sort_order: 1,
  status: null,
  rest_day: false,
  ...over,
});
const tick = (
  id: string,
  itemId: string,
  day: LocalDate,
  status: 'done' | 'partial' = 'done',
): QueuedWrite => ({
  kind: 'tick',
  id,
  itemId,
  day,
  tz: 'Europe/London',
  status,
  completedAt: 'T',
});

describe('weekDays', () => {
  it('runs Monday to Sunday around any day', () => {
    expect(weekDays(wed)).toEqual(weekDays(addDays(mon, 6)));
    expect(weekDays(wed)[0]).toBe(mon);
    expect(weekDays(mon).at(-1)).toBe(addDays(mon, 6));
  });
});

describe('weekView', () => {
  const items = [
    item(mon, 'a', { status: 'done' }),
    item(addDays(mon, 1), 'a', { status: 'partial' }),
    item(wed, 'a'),
    item(addDays(mon, 3), 'a'),
    item(mon, 'b', { title_en: 'Walk' }),
    item(addDays(mon, 5), 'b', { rest_day: true }),
  ];

  it('one row per practice, in order, with each day’s cell; nothing is ever “missed”', () => {
    const view = weekView(items, [], wed, 'en');
    expect(view.todayIndex).toBe(2);
    expect(view.rows.map((r) => r.title)).toEqual(['Yoga a', 'Walk']);
    expect(view.rows[0]?.cells).toEqual(['done', 'partial', 'open', 'ahead', 'none', 'none', 'none']);
    expect(view.rows[1]?.cells).toEqual(['open', 'none', 'none', 'none', 'none', 'rest', 'none']);
    expect(view.rings[5]?.rest).toBe(true);
    expect(view.rings[0]?.practices).toEqual([
      { id: 'i-a', done: true },
      { id: 'i-b', done: false },
    ]);
    expect([view.done, view.due]).toEqual([2, 4]);
    expect(view.queued).toBe(false);
  });

  it('marks a practice only partly done on its ring, and counts how many were', () => {
    const view = weekView(items, [], wed, 'en');
    expect(view.rings[1]?.practices).toEqual([{ id: 'i-a', done: true, partial: true }]);
    expect(view.partial).toBe(1);
    // Raised to done while waiting on this device: lit in full.
    const raised = weekView(items, [tick('t', 'i-a', addDays(mon, 1))], wed, 'en');
    expect(raised.rings[1]?.practices).toEqual([{ id: 'i-a', done: true }]);
    expect([raised.done, raised.partial]).toEqual([2, 0]);
  });

  it('lays waiting writes on top, and speaks the client’s language', () => {
    const queue: QueuedWrite[] = [tick('t', 'i-a', wed), { kind: 'rest', id: 'r', day: mon }];
    const view = weekView(items, queue, wed, 'es-ES');
    expect(view.rows[0]?.title).toBe('Yoga a (es)');
    expect(view.rows[0]?.cells.slice(0, 3)).toEqual(['done', 'partial', 'done']);
    expect(view.rings[0]?.rest).toBe(true);
    expect(view.rows[1]?.cells[0]).toBe('rest');
    expect([view.done, view.due]).toEqual([2, 2]); // Monday is a rest day now
    expect(view.queued).toBe(true);
  });

  it('two slots of one practice on a day show the better; rows outside the week are ignored', () => {
    const view = weekView(
      [item(mon, 'a'), item(mon, 'a', { item_id: 'i-a2', status: 'partial' }), item(addDays(mon, -1), 'c')],
      [],
      wed,
      'en',
    );
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]?.cells[0]).toBe('partial');
  });

  it('never counts more done than due, and every cell matches its ring', () => {
    const day = fc.integer({ min: 0, max: 6 }).map((n) => addDays(mon, n));
    const row = fc.record({
      day,
      practice: fc.constantFrom('a', 'b', 'c'),
      status: fc.constantFrom<'done' | 'partial' | null>('done', 'partial', null),
      rest: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(row, { maxLength: 15 }), day, (rows, today) => {
        const seen = new Set<string>();
        const items = rows
          .filter((r) => !seen.has(`${r.day}${r.practice}`) && seen.add(`${r.day}${r.practice}`))
          .map((r) =>
            item(r.day, r.practice, {
              item_id: `${r.day}-${r.practice}`,
              status: r.status,
              rest_day: r.rest,
            }),
          );
        const view = weekView(items, [], today, 'en');
        expect(view.done).toBeLessThanOrEqual(view.due);
        for (const r of view.rows)
          r.cells.forEach((cell, d) => {
            if (cell === 'done' || cell === 'partial')
              expect(view.rings[d]?.practices.some((p) => p.done)).toBe(true);
            if (cell === 'ahead') expect((view.days[d] ?? '') > today).toBe(true);
          });
      }),
    );
  });
});

describe('consistency and gaps', () => {
  it('percent rounds down, and is null with nothing due or nothing readable', () => {
    expect(percentOf(23, 28)).toBe(82);
    expect(percentOf(2, 3)).toBe(66);
    expect(percentOf(0, 0)).toBeNull();
    expect(percentOf(null, null)).toBeNull();
  });

  it('welcomes back after missed practice days, not on a first week or once today is practised', () => {
    const day = { dueToday: true, restToday: false, practisedToday: false };
    expect(welcomeBack({ ...day, missedDays: GAP_DAYS })).toBe(true);
    expect(welcomeBack({ ...day, missedDays: GAP_DAYS - 1 })).toBe(false);
    expect(welcomeBack({ ...day, missedDays: 10, practisedToday: true })).toBe(false);
    expect(welcomeBack({ ...day, missedDays: null })).toBe(false);
  });

  it('never welcomes back on a rest day or a day with nothing due', () => {
    const day = { missedDays: 10, practisedToday: false };
    expect(welcomeBack({ ...day, dueToday: true, restToday: true })).toBe(false);
    expect(welcomeBack({ ...day, dueToday: false, restToday: false })).toBe(false);
  });

  it('checks the days in between only when there are enough of them', () => {
    const monday = asLocalDate('2026-11-09');
    const friday = asLocalDate('2026-11-06');
    // Friday to Monday on a Mon/Wed/Fri plan: two days in between, nothing to check.
    expect(gapToCheck(friday, monday)).toBeNull();
    expect(gapToCheck(null, monday)).toBeNull();
    expect(gapToCheck(addDays(monday, -4), monday)).toEqual({
      from: addDays(monday, -3),
      to: addDays(monday, -1),
    });
    // Capped to the 91 days consistency takes.
    expect(gapToCheck(addDays(monday, -200), monday)).toEqual({
      from: addDays(monday, -91),
      to: addDays(monday, -1),
    });
  });

  it('the reflection opens on Friday', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => reflectionOpen(addDays(mon, n)))).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
      true,
    ]);
  });
});

describe('reflections', () => {
  const r = (id: string, day: LocalDate, mood: number | null, text: string | null = null): QueuedWrite => ({
    kind: 'reflection',
    id,
    day,
    mood,
    text,
  });

  it('a waiting reflection shows over the server’s, only for its week', () => {
    expect(reflectionView(null, [], mon)).toEqual({ mood: null, text: null, saved: false, queued: false });
    expect(reflectionView({ mood: 3, text: null }, [], mon)).toMatchObject({
      mood: 3,
      saved: true,
      queued: false,
    });
    expect(
      reflectionView({ mood: 3, text: null }, [r('x', mon, 5, 'Calm'), r('y', addDays(mon, 7), 1)], mon),
    ).toEqual({
      mood: 5,
      text: 'Calm',
      saved: true,
      queued: true,
    });
  });

  it('accepted writes go into the cached week', () => {
    const data = {
      weekStart: mon,
      reflection: null,
      items: [item(mon, 'a'), item(wed, 'a', { status: 'done' })],
    };
    expect(applyWeekSent(data, r('x', mon, 4)).reflection).toEqual({ mood: 4, text: null });
    expect(applyWeekSent(data, r('x', addDays(mon, 7), 4))).toBe(data);
    expect(applyWeekSent(data, tick('t', 'i-a', mon, 'partial')).items[0]?.status).toBe('partial');
    expect(applyWeekSent(data, tick('t', 'i-a', wed, 'partial')).items[1]?.status).toBe('done');
    expect(
      applyWeekSent(data, { kind: 'untick', id: 'u', itemId: 'i-a', day: wed }).items[1]?.status,
    ).toBeNull();
    expect(applyWeekSent(data, { kind: 'rest', id: 'r', day: mon }).items.map((i) => i.rest_day)).toEqual([
      true,
      false,
    ]);
    expect(applyWeekSent(data, { kind: 'unrest', id: 'r', day: mon }).items[0]?.rest_day).toBe(false);
    expect(
      applyWeekSent(data, { kind: 'feedback', id: 'f', itemId: 'i-a', day: mon, mood: 2, note: null }),
    ).toBe(data);
  });

  it('a sent write never changes what the screen shows once it leaves the queue', () => {
    const write = fc.oneof(
      fc
        .record({
          d: fc.integer({ min: 0, max: 6 }),
          s: fc.constantFrom<'done' | 'partial'>('done', 'partial'),
        })
        .map(({ d, s }) => tick(`t${d}`, 'i-a', addDays(mon, d), s)),
      fc
        .integer({ min: 0, max: 6 })
        .map((d): QueuedWrite => ({ kind: 'untick', id: `u${d}`, itemId: 'i-a', day: addDays(mon, d) })),
      fc
        .integer({ min: 0, max: 6 })
        .map((d): QueuedWrite => ({ kind: 'rest', id: `r${d}`, day: addDays(mon, d) })),
      fc
        .integer({ min: 0, max: 6 })
        .map((d): QueuedWrite => ({ kind: 'unrest', id: `n${d}`, day: addDays(mon, d) })),
      fc.integer({ min: 1, max: 5 }).map((m) => r(`x${m}`, mon, m)),
    );
    const status = fc.constantFrom<'done' | 'partial' | null>('done', 'partial', null);
    fc.assert(
      fc.property(
        fc.array(status, { minLength: 7, maxLength: 7 }),
        fc.array(write, { minLength: 1, maxLength: 6 }),
        (statuses, queue) => {
          const data = {
            weekStart: mon,
            reflection: null,
            items: statuses.map((s, d) => item(addDays(mon, d), 'a', { status: s })),
          };
          const [head, ...rest] = queue as [QueuedWrite, ...QueuedWrite[]];
          const sent = applyWeekSent(data, head);
          // Only "waiting on this device" may change.
          const shown = (v: ReturnType<typeof weekView>) => ({ ...v, queued: undefined });
          expect(shown(weekView(sent.items, rest, wed, 'en'))).toEqual(
            shown(weekView(data.items, queue, wed, 'en')),
          );
          expect(reflectionView(sent.reflection, rest, mon)).toMatchObject({
            mood: reflectionView(data.reflection, queue, mon).mood,
          });
        },
      ),
    );
  });
});

describe('rest days with nothing due', () => {
  const monday = asLocalDate('2026-11-02');
  const wednesday = asLocalDate('2026-11-04');

  it('shows a rest day the server has even when no practice is due that day', () => {
    const view = weekView([], [], wednesday, 'en', [wednesday]);
    expect(view.rings.map((r) => r.rest)).toEqual([false, false, true, false, false, false, false]);
  });

  it("a sent rest or unrest keeps the week's rest days in step", () => {
    const data = { items: [], weekStart: monday, reflection: null, restDays: [wednesday] };
    const unrested = applyWeekSent(data, { kind: 'unrest', id: 'u', day: wednesday });
    expect(unrested.restDays).toEqual([]);
    const rested = applyWeekSent(unrested, { kind: 'rest', id: 'r', day: monday });
    expect(rested.restDays).toEqual([monday]);
    expect(applyWeekSent(rested, { kind: 'rest', id: 'r2', day: monday }).restDays).toEqual([monday]);
  });
});
