import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { asLocalDate, addDays } from './time';
import type { QueuedWrite } from './queue';
import {
  applySent,
  firstName,
  greeting,
  localHour,
  programmeDay,
  todayView,
  undoOf,
  type TodayItem,
} from './today';

const day = asLocalDate('2026-11-03');
const item = (id: string, over: Partial<TodayItem> = {}): TodayItem => ({
  item_id: id,
  practice_id: `p-${id}`,
  type: 'yoga',
  title_en: `Yoga ${id}`,
  title_es: `Yoga ${id} (es)`,
  instructions_en: 'Breathe',
  instructions_es: 'Respira',
  duration_min: 10,
  media_url: null,
  time_of_day: 'morning',
  status: null,
  rest_day: false,
  ...over,
});

describe('greeting', () => {
  it('follows the local hour', () => {
    expect(greeting(4)).toBe('evening');
    expect(greeting(5)).toBe('morning');
    expect(greeting(11)).toBe('morning');
    expect(greeting(12)).toBe('afternoon');
    expect(greeting(17)).toBe('afternoon');
    expect(greeting(18)).toBe('evening');
    expect(greeting(0)).toBe('evening');
  });

  it('keeps English’s hours in English, and Spanish’s in Spanish', () => {
    expect(greeting(18, 'en')).toBe('evening');
    expect(greeting(18, 'en-GB')).toBe('evening');
    // "Buenas tardes" until nine, "buenas noches" from then.
    expect(greeting(11, 'es')).toBe('morning');
    expect(greeting(12, 'es')).toBe('afternoon');
    expect(greeting(18, 'es')).toBe('afternoon');
    expect(greeting(20, 'es')).toBe('afternoon');
    expect(greeting(21, 'es')).toBe('evening');
    expect(greeting(21, 'es-MX')).toBe('evening');
    expect(greeting(4, 'es')).toBe('evening');
    expect(greeting(5, 'es')).toBe('morning');
  });

  it('gives every hour of the day a greeting in either language', () => {
    for (const language of ['en', 'es'])
      for (let hour = 0; hour < 24; hour++)
        expect(['morning', 'afternoon', 'evening']).toContain(greeting(hour, language));
  });

  it('reads the hour in the client’s time zone', () => {
    const instant = new Date('2026-07-01T23:30:00Z');
    expect(localHour(instant, 'Europe/London')).toBe(0);
    expect(localHour(instant, 'America/New_York')).toBe(19);
    expect(localHour(new Date('2026-07-01T11:00:00Z'), 'UTC')).toBe(11);
  });
});

describe('firstName', () => {
  it('takes the first word', () => {
    expect(firstName('Ana María López')).toBe('Ana');
    expect(firstName('  Nuno  ')).toBe('Nuno');
    expect(firstName('')).toBe('');
    expect(firstName(null)).toBe('');
    expect(firstName(undefined)).toBe('');
  });
});

describe('programmeDay', () => {
  it('counts the day of the programme today falls in', () => {
    expect(programmeDay([{ starts_on: '2026-11-01', ends_on: '2027-01-29' }], day)).toEqual({
      day: 3,
      total: 90,
    });
    expect(programmeDay([{ starts_on: '2026-11-03', ends_on: '2026-11-03' }], day)).toEqual({
      day: 1,
      total: 1,
    });
  });

  it('picks the earliest running programme, and nothing outside every programme', () => {
    const later = { starts_on: '2026-11-02', ends_on: '2026-11-30' };
    const earlier = { starts_on: '2026-10-01', ends_on: '2026-12-31' };
    const over = { starts_on: '2026-09-01', ends_on: '2026-10-31' };
    expect(programmeDay([later, over, earlier], day)).toEqual({ day: 34, total: 92 });
    expect(programmeDay([over], day)).toBeNull();
    expect(programmeDay([], day)).toBeNull();
  });

  it('always lands within 1..total for a day inside the programme', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 366 }), fc.integer({ min: 0, max: 366 }), (len, at) => {
        const start = asLocalDate('2026-01-01');
        const p = { starts_on: start, ends_on: addDays(start, len) };
        const today = addDays(start, Math.min(at, len));
        const r = programmeDay([p], today);
        expect(r?.total).toBe(len + 1);
        expect(r?.day).toBeGreaterThanOrEqual(1);
        expect(r?.day).toBeLessThanOrEqual(len + 1);
      }),
    );
  });
});

describe('todayView', () => {
  it('lays waiting writes over the server and counts what is done', () => {
    const items = [item('a'), item('b', { status: 'done' }), item('c')];
    const queue: QueuedWrite[] = [
      { kind: 'tick', id: 'w1', itemId: 'a', day, tz: 'Europe/London', status: 'partial', completedAt: 'T' },
      { kind: 'untick', id: 'w2', itemId: 'b', day },
    ];
    const v = todayView(items, queue, day, 'en');
    expect(v.cards.map((c) => [c.item.item_id, c.status, c.queued])).toEqual([
      ['a', 'partial', true],
      ['b', null, true],
      ['c', null, false],
    ]);
    expect(v.done).toBe(1);
    expect(v.cards[0]?.title).toBe('Yoga a');
    expect(v.rest).toBe(false);
    expect(v.restQueued).toBe(false);
  });

  it('speaks the client’s language and shows rest days', () => {
    const v = todayView([item('a', { rest_day: true })], [], day, 'es-ES');
    expect(v.cards[0]?.title).toBe('Yoga a (es)');
    expect(v.cards[0]?.instructions).toBe('Respira');
    expect(v.rest).toBe(true);
    const undone = todayView([item('a', { rest_day: true })], [{ kind: 'unrest', id: 'r', day }], day, 'en');
    expect(undone).toMatchObject({ rest: false, restQueued: true });
    expect(todayView([], [{ kind: 'rest', id: 'r', day }], day, 'en')).toMatchObject({
      cards: [],
      rest: true,
      done: 0,
    });
  });
});

describe('undoOf', () => {
  const now = new Date('2026-11-03T08:00:00Z');
  const tz = 'Europe/Madrid';
  const tick: QueuedWrite = {
    kind: 'tick',
    id: 't',
    itemId: 'a',
    day,
    tz,
    status: 'done',
    completedAt: 'T',
  };

  it('undoes a new tick, and puts back an undone one as it was', () => {
    expect(undoOf(tick, null, 'u', now, tz)).toEqual({ kind: 'untick', id: 'u', itemId: 'a', day });
    expect(undoOf({ kind: 'untick', id: 'x', itemId: 'a', day }, 'partial', 'u', now, tz)).toEqual({
      kind: 'tick',
      id: 'u',
      itemId: 'a',
      day,
      tz,
      status: 'partial',
      completedAt: now.toISOString(),
    });
  });

  it('flips rest days, and has nothing to undo where the server can’t go back', () => {
    expect(undoOf({ kind: 'rest', id: 'r', day }, null, 'u', now, tz)).toEqual({
      kind: 'unrest',
      id: 'u',
      day,
    });
    expect(undoOf({ kind: 'unrest', id: 'r', day }, null, 'u', now, tz)).toEqual({
      kind: 'rest',
      id: 'u',
      day,
    });
    expect(undoOf(tick, 'partial', 'u', now, tz)).toBeNull();
    expect(undoOf({ kind: 'untick', id: 'x', itemId: 'a', day }, null, 'u', now, tz)).toBeNull();
    expect(
      undoOf({ kind: 'feedback', id: 'f', itemId: 'a', day, mood: 3, note: null }, null, 'u', now, tz),
    ).toBeNull();
  });
});

describe('applySent', () => {
  const data = { day, items: [item('a'), item('b', { status: 'done' })] };
  const tick = (itemId: string, status: 'done' | 'partial', on = day): QueuedWrite => ({
    kind: 'tick',
    id: `t-${itemId}`,
    itemId,
    day: on,
    tz: 'Europe/London',
    status,
    completedAt: 'T',
  });

  it('puts an accepted write into the server answer, keeping done as done', () => {
    expect(applySent(data, tick('a', 'partial')).items.map((i) => i.status)).toEqual(['partial', 'done']);
    expect(applySent(data, tick('b', 'partial')).items.map((i) => i.status)).toEqual([null, 'done']);
    const unticked = applySent(data, { kind: 'untick', id: 'u', itemId: 'b', day });
    expect(unticked.items.map((i) => i.status)).toEqual([null, null]);
    const rested = applySent(data, { kind: 'rest', id: 'r', day });
    expect(rested.items.every((i) => i.rest_day)).toBe(true);
    expect(applySent(rested, { kind: 'unrest', id: 'r2', day }).items.some((i) => i.rest_day)).toBe(false);
    const feedback: QueuedWrite = { kind: 'feedback', id: 'f', itemId: 'a', day, mood: 3, note: null };
    expect(applySent(data, feedback)).toEqual(data);
  });

  it('leaves another day alone', () => {
    expect(applySent(data, tick('a', 'done', addDays(day, -1)))).toBe(data);
  });

  it('never changes what the screen shows when the head write leaves the queue', () => {
    const status = fc.constantFrom<'done' | 'partial' | null>('done', 'partial', null);
    const write = fc.oneof(
      fc
        .record({
          itemId: fc.constantFrom('a', 'b'),
          status: fc.constantFrom<'done' | 'partial'>('done', 'partial'),
        })
        .map(({ itemId, status: s }) => tick(itemId, s)),
      fc.constantFrom('a', 'b').map((itemId): QueuedWrite => ({ kind: 'untick', id: 'u', itemId, day })),
      fc.constantFrom<QueuedWrite>({ kind: 'rest', id: 'r', day }, { kind: 'unrest', id: 'r', day }),
    );
    fc.assert(
      fc.property(
        status,
        status,
        fc.boolean(),
        fc.array(write, { minLength: 1, maxLength: 6 }),
        (sa, sb, rest, queue) => {
          const server = {
            day,
            items: [item('a', { status: sa, rest_day: rest }), item('b', { status: sb, rest_day: rest })],
          };
          const [head, ...rest_] = queue as [QueuedWrite, ...QueuedWrite[]];
          const before = todayView(server.items, queue, day, 'en');
          const after = todayView(applySent(server, head).items, rest_, day, 'en');
          expect(after.cards.map((c) => c.status)).toEqual(before.cards.map((c) => c.status));
          expect(after.rest).toBe(before.rest);
        },
      ),
    );
  });
});
