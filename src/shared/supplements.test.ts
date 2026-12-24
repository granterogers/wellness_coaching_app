import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { QueuedWrite } from './queue';
import { addDays, asLocalDate, type LocalDate } from './time';
import {
  adherence,
  applySupplementSent,
  checkSupplement,
  checkSupplementItem,
  emptySupplement,
  sameSupplementItem,
  supplementItemRowOf,
  supplementRowOf,
  isSupplementTime,
  SUPPLEMENT_TIMES,
  supplementsView,
  supplementWeek,
  type SupplementDay,
} from './supplements';

const mon = asLocalDate('2026-11-02');
const wed = addDays(mon, 2);
const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
const row = (day: LocalDate, name: string, over: Partial<SupplementDay> = {}): SupplementDay => ({
  day,
  item_id: `i-${name}`,
  practice_id: `p-${name}`,
  title_en: `${name} en`,
  title_es: `${name} es`,
  note_en: `Note ${name}`,
  note_es: `Nota ${name}`,
  amount_en: '200 mg',
  amount_es: '200 mg',
  time_of_day: 'before_bed',
  taken: false,
  ...over,
});
const tick = (itemId: string, day: LocalDate): QueuedWrite => ({
  kind: 'tick',
  id: `t-${itemId}-${day}`,
  itemId,
  day,
  tz: 'Europe/London',
  status: 'done',
  completedAt: '2026-11-04T08:00:00Z',
});
const untick = (itemId: string, day: LocalDate): QueuedWrite => ({
  kind: 'untick',
  id: `u-${itemId}`,
  itemId,
  day,
});

describe('supplementsView', () => {
  it('shows the day’s rows in the client’s language, with waiting writes on top', () => {
    const rows = [row(wed, 'mag'), row(wed, 'vitd', { taken: true, note_en: '  ' }), row(mon, 'mag')];
    const en = supplementsView(rows, [tick('i-mag', wed)], wed, 'en');
    expect(en.map((r) => [r.title, r.taken, r.queued, r.note])).toEqual([
      ['mag en', true, true, 'Note mag'],
      ['vitd en', true, false, null],
    ]);
    const es = supplementsView(
      [...rows, row(wed, 'd3', { amount_en: '1000 IU', amount_es: '1000 UI' })],
      [untick('i-vitd', wed)],
      wed,
      'es-ES',
    );
    expect(es.map((r) => [r.title, r.amount, r.taken, r.note])).toEqual([
      ['mag es', '200 mg', false, 'Nota mag'],
      ['vitd es', '200 mg', false, 'Nota vitd'],
      ['d3 es', '1000 UI', false, 'Nota d3'],
    ]);
    expect(en.map((r) => r.amount)).toEqual(['200 mg', '200 mg']);
  });
  it('treats an unknown taken (null) as not taken', () => {
    expect(
      supplementsView([row(wed, 'mag', { taken: null, note_en: null })], [], wed, 'en')[0],
    ).toMatchObject({
      taken: false,
      note: null,
    });
  });
});

describe('applySupplementSent', () => {
  it('puts an accepted tick or untick into the cached rows, nothing else', () => {
    const rows = [row(wed, 'mag'), row(mon, 'mag', { taken: true })];
    expect(applySupplementSent(rows, tick('i-mag', wed)).map((r) => r.taken)).toEqual([true, true]);
    expect(applySupplementSent(rows, untick('i-mag', mon)).map((r) => r.taken)).toEqual([false, false]);
    expect(applySupplementSent(rows, { kind: 'rest', id: 'r', day: wed })).toEqual(rows);
  });
});

describe('supplementWeek', () => {
  it('lays each supplement out over the week, counting up to today', () => {
    const rows = [
      row(mon, 'mag', { taken: true }),
      row(addDays(mon, 1), 'mag'),
      row(wed, 'mag'),
      row(addDays(mon, 3), 'mag'),
      row(mon, 'vitd', { time_of_day: 'with_food', amount_en: '1000 IU', amount_es: '1000 UI' }),
      row(addDays(mon, 9), 'mag'),
    ];
    const week = supplementWeek(rows, [tick('i-mag', wed)], days, wed, 'en');
    expect(week.map((w) => [w.title, w.amount, w.time, w.cells.join(' '), w.taken, w.due])).toEqual([
      ['vitd en', '1000 IU', 'with_food', 'open none none none none none none', 0, 1],
      ['mag en', '200 mg', 'before_bed', 'taken open taken ahead none none none', 2, 3],
    ]);
    expect(supplementWeek(rows, [], days, wed, 'es')[0]?.amount).toBe('1000 UI');
  });
  it('counts today only once taken: still to take is not a day missed', () => {
    const rows = [row(mon, 'mag', { taken: true }), row(addDays(mon, 1), 'mag'), row(wed, 'mag')];
    const [open] = supplementWeek(rows, [], days, wed, 'en');
    expect(open).toMatchObject({
      cells: ['taken', 'open', 'open', 'none', 'none', 'none', 'none'],
      taken: 1,
      due: 2,
    });
    const [taken] = supplementWeek(rows, [tick('i-mag', wed)], days, wed, 'en');
    expect(taken).toMatchObject({ taken: 2, due: 3 });
  });
  it('leaves a day logging was closed (taken null) unmarked and uncounted', () => {
    const rows = [
      row(mon, 'mag', { taken: true }),
      row(addDays(mon, 1), 'mag', { taken: null }),
      row(wed, 'mag'),
    ];
    const [only] = supplementWeek(rows, [], days, addDays(mon, 3), 'en');
    expect(only).toMatchObject({
      cells: ['taken', 'none', 'open', 'none', 'none', 'none', 'none'],
      taken: 1,
      due: 2,
    });
  });
  it('keeps one row for a supplement whose amount changed mid-week, with the latest amount', () => {
    const rows = [
      row(mon, 'mag', { taken: true }),
      row(wed, 'mag', { item_id: 'i-mag2', amount_en: '300 mg', amount_es: '300 mg (es)' }),
    ];
    const [only] = supplementWeek(rows, [], days, addDays(wed, 1), 'es');
    expect(only).toMatchObject({ title: 'mag es', amount: '300 mg (es)', taken: 1, due: 2 });
  });
  it('never counts more taken than due, nor due days after today (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            d: fc.integer({ min: 0, max: 6 }),
            n: fc.constantFrom('a', 'b', 'c'),
            taken: fc.boolean(),
          }),
        ),
        fc.integer({ min: 0, max: 6 }),
        (entries, t) => {
          const today = addDays(mon, t);
          const week = supplementWeek(
            entries.map((e) => row(addDays(mon, e.d), e.n, { taken: e.taken })),
            [],
            days,
            today,
            'en',
          );
          const takenToday = (n: string) => entries.some((e) => e.n === n && e.d === t && e.taken);
          return week.every(
            (w) => w.taken <= w.due && w.due <= t + (takenToday(w.practiceId.slice(2)) ? 1 : 0),
          );
        },
      ),
    );
  });
});

describe('adherence', () => {
  it('counts days taken of days due up to today, by time of day', () => {
    const rows = [
      row(mon, 'mag', { taken: true }),
      row(addDays(mon, 1), 'mag', { taken: false }),
      row(wed, 'mag', { taken: true, amount_en: '300 mg', amount_es: '300 mg' }),
      row(addDays(mon, 4), 'mag', { taken: false }),
      row(mon, 'vitd', { time_of_day: 'with_food', taken: true }),
    ];
    expect(adherence(rows, wed, 'en')).toEqual([
      { practiceId: 'p-vitd', title: 'vitd en', amount: '200 mg', time: 'with_food', taken: 1, due: 1 },
      { practiceId: 'p-mag', title: 'mag en', amount: '300 mg', time: 'before_bed', taken: 2, due: 3 },
    ]);
  });
  it('counts today only once taken, in the reader’s language', () => {
    const rows = [
      row(mon, 'vitd', { taken: true, amount_en: '1000 IU', amount_es: '1000 UI' }),
      row(wed, 'vitd', { taken: false, amount_en: '1000 IU', amount_es: '1000 UI' }),
    ];
    expect(adherence(rows, wed, 'es')).toEqual([
      { practiceId: 'p-vitd', title: 'vitd es', amount: '1000 UI', time: 'before_bed', taken: 1, due: 1 },
    ]);
  });
  it('counts a day it may not know about (logging closed) neither way', () => {
    const rows = [row(mon, 'mag', { taken: true }), row(addDays(mon, 1), 'mag', { taken: null })];
    expect(adherence(rows, wed, 'en')[0]).toMatchObject({ taken: 1, due: 1 });
  });
  it('says nothing about what was taken when the reader may not know', () => {
    const rows = [row(mon, 'mag', { taken: null }), row(addDays(mon, 1), 'mag', { taken: null })];
    expect(adherence(rows, wed, 'es')).toEqual([
      { practiceId: 'p-mag', title: 'mag es', amount: '200 mg', time: 'before_bed', taken: null, due: 0 },
    ]);
  });
});

describe('times', () => {
  it('knows the seven times, in the day’s order', () => {
    expect(SUPPLEMENT_TIMES[0]).toBe('on_waking');
    expect(isSupplementTime('before_bed')).toBe(true);
    expect(isSupplementTime('midnight')).toBe(false);
  });
});

describe('the coach’s supplement forms', () => {
  it('needs both names and both amounts; a note is optional but bounded', () => {
    expect(checkSupplement(emptySupplement())).toEqual({
      titleEn: 'required',
      titleEs: 'required',
      amountEn: 'required',
      amountEs: 'required',
    });
    const ok = {
      titleEn: ' Magnesium ',
      titleEs: 'Magnesio',
      amountEn: ' 1000 IU ',
      amountEs: '1000 UI',
      noteEn: '',
      noteEs: '',
    };
    expect(checkSupplement(ok)).toEqual({});
    expect(checkSupplement({ ...ok, amountEs: 'x'.repeat(61), noteEs: 'y'.repeat(4001) })).toEqual({
      amountEs: 'tooLong',
      noteEs: 'tooLong',
    });
    expect(supplementRowOf(ok)).toEqual({
      type: 'supplement',
      title_en: 'Magnesium',
      title_es: 'Magnesio',
      amount_en: '1000 IU',
      amount_es: '1000 UI',
      instructions_en: '',
      instructions_es: '',
      duration_min: null,
      media_url: null,
    });
  });

  it('checks a programme’s supplement and writes days only for chosen days', () => {
    const d = {
      practiceId: '',
      amountEn: ' ',
      amountEs: '',
      cadence: 'specific_days' as const,
      days: [9],
      time: 'before_bed' as const,
    };
    expect(checkSupplementItem(d)).toEqual({
      practice: 'required',
      amountEn: 'required',
      amountEs: 'required',
      days: 'required',
    });
    expect(
      checkSupplementItem({
        ...d,
        practiceId: 'p',
        amountEn: 'x'.repeat(61),
        amountEs: '1',
        days: [3, 1, 3],
      }),
    ).toEqual({ amountEn: 'tooLong' });
    const good = {
      ...d,
      practiceId: 'p',
      amountEn: ' 1 capsule ',
      amountEs: '1 cápsula',
      days: [3, 1, 3, 8],
    };
    expect(supplementItemRowOf(good)).toEqual({
      practice_id: 'p',
      cadence: 'specific_days',
      days_of_week: [1, 3],
      times_per_week: null,
      time_of_day: 'before_bed',
      amount_en: '1 capsule',
      amount_es: '1 cápsula',
    });
    expect(supplementItemRowOf({ ...good, cadence: 'daily' }).days_of_week).toBeNull();
    // Days kept for another cadence don't make a different row.
    expect(sameSupplementItem({ ...good, cadence: 'daily' }, { ...good, cadence: 'daily', days: [] })).toBe(
      true,
    );
    expect(sameSupplementItem(good, { ...good, time: 'morning' })).toBe(false);
  });
});
