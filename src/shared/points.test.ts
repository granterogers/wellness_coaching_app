import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  POINTS,
  dayPoints,
  levelFloor,
  levelOf,
  milestonesBetween,
  pointsForTick,
  streakOf,
  totalPoints,
  type GameSettings,
  type ProgressDay,
  type Streak,
} from './points';
import { addDays, asLocalDate, daysBetween, type LocalDate } from './time';

const TODAY = asLocalDate('2026-12-16'); // a Wednesday

const day = (d: LocalDate, over: Partial<ProgressDay> = {}): ProgressDay => ({
  day: d,
  due: 3,
  done: 0,
  partial: 0,
  feelings: 0,
  notes: 0,
  rest: false,
  ...over,
});

/** `pattern` from `start`, one character a day: x done everything, p partly, r rest, . nothing, - nothing due. */
function days(start: LocalDate, pattern: string): ProgressDay[] {
  return Array.from({ length: pattern.length }, (_, i) => {
    const c = pattern.charAt(i);
    const d = addDays(start, i);
    if (c === 'x') return day(d, { done: 3 });
    if (c === 'p') return day(d, { partial: 1 });
    if (c === 'r') return day(d, { rest: true });
    if (c === '-') return day(d, { due: 0 });
    return day(d);
  });
}

const weekly = (target = 5): GameSettings => ({
  ...DEFAULT_SETTINGS,
  streak: 'weekly',
  weeklyTarget: target,
});

const arbDay = (d: LocalDate) =>
  fc
    .record({
      due: fc.integer({ min: 0, max: 5 }),
      done: fc.integer({ min: 0, max: 5 }),
      partial: fc.integer({ min: 0, max: 5 }),
      feelings: fc.integer({ min: 0, max: 5 }),
      notes: fc.integer({ min: 0, max: 5 }),
      rest: fc.boolean(),
    })
    .map((r) => ({ day: d, ...r }));

const arbHistory = (start: LocalDate, length: number) =>
  fc.tuple(...Array.from({ length }, (_, i) => arbDay(addDays(start, i))));

describe('dayPoints', () => {
  it('each done practice, partly done, feelings, notes and the full day', () => {
    expect(dayPoints(day(TODAY))).toBe(0);
    expect(dayPoints(day(TODAY, { done: 1 }))).toBe(POINTS.done);
    expect(dayPoints(day(TODAY, { done: 1, partial: 1, feelings: 2, notes: 1 }))).toBe(
      POINTS.done + POINTS.partial + 2 * POINTS.feeling + POINTS.note,
    );
    expect(dayPoints(day(TODAY, { done: 3 }))).toBe(3 * POINTS.done + POINTS.fullDay);
  });

  it('a rest day earns its own points, practice done anyway still counts, no full-day bonus', () => {
    expect(dayPoints(day(TODAY, { rest: true }))).toBe(POINTS.rest);
    expect(dayPoints(day(TODAY, { rest: true, done: 3 }))).toBe(POINTS.rest + 3 * POINTS.done);
  });

  it('nothing counts twice: no more ticks than due, no more feelings or notes than ticks', () => {
    expect(dayPoints(day(TODAY, { due: 1, done: 4, partial: 2, feelings: 9, notes: 9 }))).toBe(
      POINTS.done + POINTS.feeling + POINTS.note + POINTS.fullDay,
    );
    expect(dayPoints(day(TODAY, { due: 0, done: 2 }))).toBe(0);
  });

  it('property: never negative, and doing more never earns less', () => {
    fc.assert(
      fc.property(arbDay(TODAY), fc.constantFrom('done', 'partial', 'feelings', 'notes'), (d, key) => {
        expect(dayPoints(d)).toBeGreaterThanOrEqual(0);
        const more = { ...d, [key]: d[key] + 1 };
        // Turning a partly done practice into a done one is "more" too.
        expect(dayPoints(more)).toBeGreaterThanOrEqual(dayPoints(d));
      }),
    );
  });
});

describe('totalPoints', () => {
  it('days plus one reflection a week, however often it was saved', () => {
    const history = days(asLocalDate('2026-12-07'), 'xx');
    const total = totalPoints(history, [
      asLocalDate('2026-12-07'),
      asLocalDate('2026-12-07'),
      asLocalDate('2026-12-14'),
    ]);
    expect(total).toBe(2 * (3 * POINTS.done + POINTS.fullDay) + 2 * POINTS.reflection);
  });
});

describe('levels', () => {
  it('level 1 from 0, then 100, 250, 450, 700', () => {
    expect([1, 2, 3, 4, 5].map(levelFloor)).toEqual([0, 100, 250, 450, 700]);
    expect(levelOf(0)).toEqual({ level: 1, floor: 0, next: 100, progress: 0 });
    expect(levelOf(99).level).toBe(1);
    expect(levelOf(100).level).toBe(2);
    expect(levelOf(175)).toEqual({ level: 2, floor: 100, next: 250, progress: 0.5 });
    expect(levelOf(-5).level).toBe(1);
  });

  it('property: the level holds the points, and more points never lower it', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2_000_000 }), fc.integer({ min: 0, max: 5000 }), (p, more) => {
        const l = levelOf(p);
        expect(l.floor).toBeLessThanOrEqual(p);
        expect(p).toBeLessThan(l.next);
        expect(l.progress).toBeGreaterThanOrEqual(0);
        expect(l.progress).toBeLessThan(1);
        expect(levelOf(p + more).level).toBeGreaterThanOrEqual(l.level);
      }),
    );
  });
});

describe('weekly streak', () => {
  const monday = asLocalDate('2026-11-16');

  it('weeks in a row hitting the target; a rest day counts as a day', () => {
    // Three full weeks: 5 days, then 4 days plus a rest day, then 6 days; this week so far 1.
    const history = days(monday, 'xxxxx..' + 'xxrxx..' + 'xxxxxx.' + 'x');
    const s = streakOf(history, monday, addDays(monday, 21), weekly());
    expect(s).toEqual({ mode: 'weekly', current: 3, best: 3, todayCounts: false });
  });

  it('a week short of the target starts it again; the best stays', () => {
    const history = days(monday, 'xxxxx..' + 'xxxxx..' + 'xxx....' + 'xxxxx..');
    expect(streakOf(history, monday, addDays(monday, 27), weekly())).toMatchObject({ current: 1, best: 2 });
  });

  it('the week in progress never breaks it, and adds once it counts', () => {
    const history = days(monday, 'xxxxx..' + '.');
    expect(streakOf(history, monday, addDays(monday, 7), weekly())).toMatchObject({
      current: 1,
      todayCounts: false,
    });
    const done = days(monday, 'xxxxx..' + 'xxxxx');
    expect(streakOf(done, monday, addDays(monday, 11), weekly())).toMatchObject({
      current: 2,
      todayCounts: true,
    });
  });

  it('a first week started midweek asks only for the days left in it', () => {
    const thursday = asLocalDate('2026-11-19');
    const history = days(thursday, 'xxxx' + 'xxxxx..');
    expect(streakOf(history, thursday, addDays(thursday, 10), weekly())).toMatchObject({ current: 2 });
  });

  it('the coach’s target: 3 days a week', () => {
    const history = days(monday, 'x.x.x..' + 'x.x....');
    expect(streakOf(history, monday, addDays(monday, 13), weekly(3))).toMatchObject({ current: 1 });
    expect(streakOf(history, monday, addDays(monday, 13), weekly(7))).toMatchObject({ current: 0 });
  });
});

describe('daily streaks', () => {
  const start = asLocalDate('2026-11-28');
  const daily: GameSettings = { ...DEFAULT_SETTINGS, streak: 'daily' };
  const protectedTwo: GameSettings = { ...DEFAULT_SETTINGS, streak: 'protected', pauseDays: 2 };

  it('days in a row; rest days and days with nothing due keep it', () => {
    const history = days(start, 'xxr-x');
    expect(streakOf(history, start, addDays(start, 4), daily)).toEqual({
      mode: 'daily',
      current: 5,
      best: 5,
      todayCounts: true,
    });
  });

  it('classic: a missed day starts it again', () => {
    const history = days(start, 'xxx.xx');
    expect(streakOf(history, start, addDays(start, 5), daily)).toMatchObject({ current: 2, best: 3 });
  });

  it('today not yet done neither breaks nor adds', () => {
    const history = days(start, 'xxx.');
    expect(streakOf(history, start, addDays(start, 3), daily)).toMatchObject({
      current: 3,
      todayCounts: false,
    });
  });

  it('protected: pause days forgive missed days, a fresh allowance each month', () => {
    // 28 Nov – 6 Dec: two misses in November are forgiven, then two in December; a third is not.
    const history = days(start, 'x..x' + '..x' + '.x');
    const s = streakOf(history, start, addDays(start, 8), protectedTwo);
    // The third December miss isn't forgiven: it starts again, and today's practice makes it 1.
    expect(s).toMatchObject({ mode: 'protected', current: 1, best: 3 });
    const fine = days(start, 'x..x' + '..x');
    expect(streakOf(fine, start, addDays(start, 6), protectedTwo)).toMatchObject({ current: 3 });
  });

  it('none: no streak at all', () => {
    expect(
      streakOf(days(start, 'xxx'), start, addDays(start, 2), { ...DEFAULT_SETTINGS, streak: 'none' }),
    ).toBeNull();
  });

  it('before the first day: nothing yet', () => {
    expect(streakOf([], TODAY, addDays(TODAY, -1), DEFAULT_SETTINGS)).toBeNull();
  });
});

describe('streak properties', () => {
  const start = asLocalDate('2026-10-05');
  const modes: GameSettings[] = [
    weekly(5),
    weekly(2),
    { ...DEFAULT_SETTINGS, streak: 'daily' },
    { ...DEFAULT_SETTINGS, streak: 'protected', pauseDays: 2 },
  ];

  it('property: the current streak is never longer than the best, nor than the days or weeks since the start', () => {
    fc.assert(
      fc.property(arbHistory(start, 60), fc.constantFrom(...modes), (history, settings) => {
        const today = addDays(start, 59);
        const s = streakOf(history, start, today, settings) as Streak;
        expect(s.current).toBeLessThanOrEqual(s.best);
        const span = settings.streak === 'weekly' ? Math.ceil(60 / 7) + 1 : 60;
        expect(s.best).toBeLessThanOrEqual(span);
        expect(s.current).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it('property: showing up on one more day never shortens the streak', () => {
    fc.assert(
      fc.property(
        arbHistory(start, 45),
        fc.integer({ min: 0, max: 44 }),
        fc.constantFrom(...modes),
        (history, i, settings) => {
          const today = addDays(start, 44);
          const before = streakOf(history, start, today, settings) as Streak;
          const more = history.map((d, j) =>
            j === i ? { ...d, done: d.done + 1, due: Math.max(d.due, 1) } : d,
          );
          const after = streakOf(more, start, today, settings) as Streak;
          expect(after.current).toBeGreaterThanOrEqual(before.current);
          expect(after.best).toBeGreaterThanOrEqual(before.best);
        },
      ),
    );
  });

  it('property: today, not done yet, takes nothing from a streak that counted yesterday', () => {
    fc.assert(
      fc.property(arbHistory(start, 30), fc.constantFrom(...modes), (history, settings) => {
        const yesterday = addDays(start, 29);
        const today = addDays(start, 30);
        const before = streakOf(history, start, yesterday, settings) as Streak;
        const after = streakOf([...history, day(today)], start, today, settings) as Streak;
        expect(daysBetween(yesterday, today)).toBe(1);
        if (before.todayCounts) expect(after.current).toBe(before.current);
        expect(after.best).toBeGreaterThanOrEqual(before.best);
      }),
    );
  });
});

describe('milestones', () => {
  const streak = (current: number, mode: Streak['mode'] = 'weekly'): Streak => ({
    mode,
    current,
    best: current,
    todayCounts: true,
  });

  it('each level crossed, and a streak reaching a milestone', () => {
    expect(milestonesBetween({ points: 90, streak: streak(3) }, { points: 260, streak: streak(4) })).toEqual([
      { kind: 'level', level: 2 },
      { kind: 'level', level: 3 },
      { kind: 'streak', mode: 'weekly', length: 4 },
    ]);
  });

  it('nothing when nothing was reached, or when the streak type changed', () => {
    expect(milestonesBetween({ points: 10, streak: streak(1) }, { points: 20, streak: streak(1) })).toEqual(
      [],
    );
    expect(
      milestonesBetween({ points: 10, streak: streak(6) }, { points: 20, streak: streak(7, 'daily') }),
    ).toEqual([]);
  });
});

describe('pointsForTick', () => {
  it('what a tick adds, with the full-day bonus on the last one', () => {
    const d = day(TODAY, { done: 1 });
    expect(pointsForTick(d, { status: 'done', feeling: false, note: false })).toBe(POINTS.done);
    expect(pointsForTick(d, { status: 'partial', feeling: true, note: true })).toBe(
      POINTS.partial + POINTS.feeling + POINTS.note,
    );
    expect(pointsForTick(day(TODAY, { done: 2 }), { status: 'done', feeling: false, note: false })).toBe(
      POINTS.done + POINTS.fullDay,
    );
  });
});
