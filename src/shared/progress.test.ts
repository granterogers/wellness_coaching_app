import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, levelOf, POINTS, totalPoints, type ProgressDay } from './points';
import {
  glowOf,
  laterDay,
  levelBand,
  PROGRESS_RANGE_DAYS,
  progressOf,
  progressRanges,
  settingsFrom,
  streakPhrase,
  todayRow,
} from './progress';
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

  it('keeps the server’s row when it asks nothing of the day (logging paused)', () => {
    const closed = row(TODAY, { due: 0 });
    expect(todayRow(TODAY, view(['done', null]), closed)).toBe(closed);
    // A row for another day, or a day with nothing listed here either, changes nothing.
    expect(todayRow(TODAY, view(['done']), row(D('2026-12-15'), { due: 0 }))).toEqual(
      row(TODAY, { due: 1, done: 1 }),
    );
    expect(todayRow(TODAY, view([], true), closed)).toEqual(row(TODAY, { due: 0, rest: true }));
  });

  it('keeps the server’s rest day when nothing is listed here to carry it', () => {
    const rested = row(TODAY, { due: 0, rest: true });
    expect(todayRow(TODAY, view([]), rested)).toEqual(rested);
    // With practices listed, the list says whether the day is rested.
    expect(todayRow(TODAY, view([null]), row(TODAY, { due: 1, rest: true })).rest).toBe(false);
    expect(todayRow(TODAY, view([]), row(D('2026-12-15'), { due: 0, rest: true })).rest).toBe(false);
  });
});

describe('laterDay', () => {
  it('the later of two days, either way round', () => {
    expect(laterDay(D('2026-12-16'), D('2026-12-17'))).toBe('2026-12-17');
    expect(laterDay(D('2026-12-17'), D('2026-12-16'))).toBe('2026-12-17');
    expect(laterDay(D('2026-12-17'), D('2026-12-17'))).toBe('2026-12-17');
  });
});

describe('glowOf', () => {
  const at = (points: number) => glowOf({ points, level: levelOf(points), streak: null });

  it('faintest at level 1, full from level 10', () => {
    expect(at(0)).toBe(0);
    expect(at(levelOf(1_000_000).floor)).toBe(1);
    expect(at(1_000_000)).toBe(1);
  });

  it('never falls as points rise, and stays within 0 to 1', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 500 }), (p, more) => {
        expect(at(p + more)).toBeGreaterThanOrEqual(at(p));
        expect(at(p)).toBeGreaterThanOrEqual(0);
        expect(at(p)).toBeLessThanOrEqual(1);
      }),
    );
  });
});

describe('streakPhrase', () => {
  it('nothing when the streak is off', () => {
    expect(streakPhrase(null)).toBeNull();
  });

  it('a fresh start at zero, else the run as it stands (never the best)', () => {
    expect(streakPhrase({ mode: 'weekly', current: 0, best: 4, todayCounts: false })).toEqual({
      kind: 'fresh',
      weekly: true,
    });
    expect(streakPhrase({ mode: 'daily', current: 0, best: 0, todayCounts: false })).toEqual({
      kind: 'fresh',
      weekly: false,
    });
    expect(streakPhrase({ mode: 'protected', current: 3, best: 9, todayCounts: true })).toEqual({
      kind: 'run',
      weekly: false,
      current: 3,
    });
    expect(streakPhrase({ mode: 'weekly', current: 2, best: 2, todayCounts: true })).toEqual({
      kind: 'run',
      weekly: true,
      current: 2,
    });
  });
});

describe('levelBand', () => {
  it('three bands of levels', () => {
    expect([1, 3, 4, 6, 7, 40].map(levelBand)).toEqual([1, 1, 2, 2, 3, 3]);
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
