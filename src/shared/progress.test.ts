import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, POINTS, totalPoints, type ProgressDay } from './points';
import { PROGRESS_RANGE_DAYS, progressOf, progressRanges, settingsFrom, todayRow } from './progress';
import { addDays, asLocalDate, daysBetween, type LocalDate } from './time';
import type { TodayCard, TodayItem, TodayView } from './today';

const D = (s: string) => asLocalDate(s);
const row = (day: LocalDate, over: Partial<ProgressDay> = {}): ProgressDay => ({
  day,
  due: 2,
  done: 0,
  partial: 0,
  feelings: 0,
  notes: 0,
  rest: false,
  ...over,
});
const card = (status: TodayCard['status']): TodayCard => ({
  item: { item_id: crypto.randomUUID() } as TodayItem,
  title: 'Sit',
  instructions: null,
  status,
  queued: false,
});
const view = (statuses: TodayCard['status'][], rest = false): TodayView => ({
  cards: statuses.map(card),
  rest,
  restQueued: false,
  done: statuses.filter((s) => s !== null).length,
});

describe('progressRanges', () => {
  it('one range for a short history, and a single day', () => {
    expect(progressRanges(D('2026-11-01'), D('2026-12-16'))).toEqual([
      { from: '2026-11-01', to: '2026-12-16' },
    ]);
    expect(progressRanges(D('2026-12-16'), D('2026-12-16'))).toEqual([
      { from: '2026-12-16', to: '2026-12-16' },
    ]);
  });

  it('nothing when the start is after the end', () => {
    expect(progressRanges(D('2026-12-17'), D('2026-12-16'))).toEqual([]);
  });

  it('splits at 366 days', () => {
    expect(progressRanges(D('2025-01-01'), D('2026-01-02'))).toEqual([
      { from: '2025-01-01', to: '2026-01-01' },
      { from: '2026-01-02', to: '2026-01-02' },
    ]);
  });

  it('covers every day exactly once, each range within the limit', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2000 }), fc.integer({ min: 0, max: 1200 }), (offset, length) => {
        const from = addDays(D('2023-01-01'), offset);
        const to = addDays(from, length);
        const ranges = progressRanges(from, to);
        expect(ranges[0]?.from).toBe(from);
        expect(ranges.at(-1)?.to).toBe(to);
        ranges.forEach((r, i) => {
          expect(daysBetween(r.from, r.to) + 1).toBeLessThanOrEqual(PROGRESS_RANGE_DAYS);
          expect(r.from <= r.to).toBe(true);
          const prev = ranges[i - 1];
          if (prev) expect(r.from).toBe(addDays(prev.to, 1));
        });
      }),
    );
  });
});

describe('settingsFrom', () => {
  it('reads the stored settings', () => {
    expect(settingsFrom({ streak_mode: 'protected', weekly_target: 3, pause_days: 4 })).toEqual({
      streak: 'protected',
      weeklyTarget: 3,
      pauseDays: 4,
    });
  });

  it('falls back to the defaults for a missing row or unknown values', () => {
    expect(settingsFrom(null)).toEqual(DEFAULT_SETTINGS);
    expect(settingsFrom({ streak_mode: 'sometimes', weekly_target: '3', pause_days: null })).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(settingsFrom({ reminders_enabled: true } as never)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('todayRow', () => {
  const TODAY = D('2026-12-16');

  it('counts what is due and ticked on this device, waiting ticks included', () => {
    expect(todayRow(TODAY, view(['done', 'partial', null]), undefined)).toEqual(
      row(TODAY, { due: 3, done: 1, partial: 1 }),
    );
  });

  it('keeps the server’s feelings and notes, and the rest day from the list', () => {
    expect(todayRow(TODAY, view([null], true), row(TODAY, { feelings: 2, notes: 1, done: 5 }))).toEqual(
      row(TODAY, { due: 1, feelings: 2, notes: 1, rest: true }),
    );
  });
});

describe('progressOf', () => {
  const START = D('2026-12-14'); // a Monday
  const TODAY = D('2026-12-16');
  const history = [row(D('2026-12-14'), { done: 2 }), row(D('2026-12-15'), { done: 1 }), row(TODAY)];

  it('points, level and streak over the history', () => {
    const p = progressOf(history, [], START, TODAY, DEFAULT_SETTINGS);
    expect(p.points).toBe(totalPoints(history, []));
    expect(p.points).toBe(3 * POINTS.done + POINTS.fullDay);
    expect(p.level.level).toBe(1);
    expect(p.streak?.mode).toBe('weekly');
  });

  it('today’s row from this device replaces the server’s', () => {
    const p = progressOf(history, [], START, TODAY, DEFAULT_SETTINGS, row(TODAY, { done: 2 }));
    expect(p.points).toBe(5 * POINTS.done + 2 * POINTS.fullDay);
  });

  it('counts a reflection once a week', () => {
    const p = progressOf(history, [D('2026-12-14'), D('2026-12-14')], START, TODAY, DEFAULT_SETTINGS);
    expect(p.points).toBe(3 * POINTS.done + POINTS.fullDay + POINTS.reflection);
  });

  it('no streak when the coach turned it off', () => {
    expect(progressOf(history, [], START, TODAY, { ...DEFAULT_SETTINGS, streak: 'none' }).streak).toBeNull();
  });

  it('adding today’s ticks never lowers the points', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }), (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const at = (done: number) =>
          progressOf(history, [], START, TODAY, DEFAULT_SETTINGS, row(TODAY, { due: 4, done })).points;
        expect(at(hi)).toBeGreaterThanOrEqual(at(lo));
      }),
    );
  });
});
