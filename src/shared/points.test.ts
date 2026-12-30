import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  bestToShow,
  MAX_POINTS,
  NOTHING_SEEN,
  POINTS,
  dayPoints,
  levelFloor,
  levelOf,
  newMilestones,
  pointsGained,
  streakByDay,
  streakOf,
  totalPoints,
  withFeedback,
  withTick,
  type GameSettings,
  type ProgressDay,
  type Streak,
  type StreakDay,
} from './points';
import type { TickStatus } from './queue';
import { addDays, asLocalDate, isoWeekStart, type LocalDate } from './time';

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

/**
 * `pattern` from `start`, one character a day: x done everything, p partly, r rest, . missed,
 * - nothing due, _ no row at all.
 */
function days(start: LocalDate, pattern: string): ProgressDay[] {
  const out: ProgressDay[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    const d = addDays(start, i);
    if (c === 'x') out.push(day(d, { done: 3 }));
    if (c === 'p') out.push(day(d, { partial: 1 }));
    if (c === 'r') out.push(day(d, { rest: true }));
    if (c === '-') out.push(day(d, { due: 0 }));
    if (c === '.') out.push(day(d));
  }
  return out;
}

const weekly = (target = 5): GameSettings => ({
  ...DEFAULT_SETTINGS,
  streak: 'weekly',
  weeklyTarget: target,
});
const daily: GameSettings = { ...DEFAULT_SETTINGS, streak: 'daily' };
const protectedTwo: GameSettings = { ...DEFAULT_SETTINGS, streak: 'protected', pauseDays: 2 };

/** A realistic day: about a third missed, a sixth with nothing due, a sixth rest; ticks never exceed due. */
const arbDay = (d: LocalDate): fc.Arbitrary<ProgressDay> =>
  fc.oneof(
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 4 }).map((due) => day(d, { due })) },
    { weight: 1, arbitrary: fc.constant(day(d, { due: 0 })) },
    { weight: 1, arbitrary: fc.integer({ min: 0, max: 4 }).map((due) => day(d, { due, rest: true })) },
    {
      weight: 2,
      arbitrary: fc.integer({ min: 1, max: 4 }).chain((due) =>
        fc.integer({ min: 0, max: due }).chain((done) =>
          fc
            .integer({ min: done === 0 ? 1 : 0, max: Math.max(due - done, done === 0 ? 1 : 0) })
            .chain((partial) =>
              fc
                .record({
                  feelings: fc.integer({ min: 0, max: done + partial }),
                  notes: fc.integer({ min: 0, max: done + partial }),
                })
                .map((r) => day(d, { due, done, partial: Math.min(partial, due - done), ...r })),
            ),
        ),
      ),
    },
  );

/** A history from `start`, with some rows dropped (a dropped row reads as a missed day). */
const arbHistory = (start: LocalDate, length: number) =>
  fc
    .tuple(
      fc.tuple(...Array.from({ length }, (_, i) => arbDay(addDays(start, i)))),
      fc.array(fc.boolean(), { minLength: length, maxLength: length }),
    )
    .map(([history, keep]) => history.filter((_, i) => keep[i] !== false || i % 5 !== 0));

/** The same rules said another way, for the properties to compare against. */
const reference = {
  kind(d: ProgressDay | undefined): 'shown' | 'free' | 'missed' {
    if (!d) return 'missed';
    if (d.done + d.partial > 0 || d.rest) return 'shown';
    return d.due === 0 ? 'free' : 'missed';
  },
  /** Classic daily: the days shown since the last miss before today, plus today if shown. */
  daily(history: ProgressDay[], start: LocalDate, today: LocalDate): number {
    const rows = new Map(history.map((d) => [d.day, d]));
    let n = 0;
    for (let d = today; d >= start; d = addDays(d, -1)) {
      const k = reference.kind(rows.get(d));
      if (d === today) {
        if (k === 'shown') n += 1;
        continue;
      }
      if (k === 'missed') break;
      if (k === 'shown') n += 1;
    }
    return n;
  },
  /** Weekly: which weeks count, then the run of counted weeks ending this week (unless it hasn't counted yet). */
  weekly(history: ProgressDay[], start: LocalDate, today: LocalDate, target: number): number {
    const rows = new Map(history.map((d) => [d.day, d]));
    const weeks: boolean[] = [];
    for (let w = isoWeekStart(start); w <= today; w = addDays(w, 7)) {
      const week = Array.from({ length: 7 }, (_, i) => addDays(w, i)).filter((d) => d >= start);
      const kinds = week.filter((d) => d <= today).map((d) => reference.kind(rows.get(d)));
      const shown = kinds.filter((k) => k === 'shown').length;
      const free = kinds.filter((k) => k === 'free').length;
      weeks.push(shown > 0 && shown + free >= Math.ceil((target * week.length) / 7));
    }
    let n = 0;
    for (let i = weeks.length - 1; i >= 0; i--) {
      if (weeks[i]) n += 1;
      else if (i !== weeks.length - 1) break;
    }
    return n;
  },
  /**
   * Protected (and classic, with no pause days), by brute force: for each day, the most days shown
   * over every stretch ending there in which no calendar month has more misses than `pauses`. A
   * missed today waits (it counts as nothing asked). Current ends today; best ends on any day.
   */
  protected(history: ProgressDay[], start: LocalDate, today: LocalDate, pauses: number) {
    const rows = new Map(history.map((d) => [d.day, d]));
    const kinds: { day: LocalDate; kind: 'shown' | 'free' | 'missed' }[] = [];
    for (let d = start; d <= today; d = addDays(d, 1)) {
      const k = reference.kind(rows.get(d));
      kinds.push({ day: d, kind: d === today && k === 'missed' ? 'free' : k });
    }
    const runEnding = (end: number) => {
      let most = 0;
      for (let from = 0; from <= end; from++) {
        const misses = new Map<string, number>();
        let shown = 0;
        let within = true;
        for (const { day: d, kind } of kinds.slice(from, end + 1)) {
          if (kind === 'shown') shown += 1;
          if (kind === 'missed') {
            const m = d.slice(0, 7);
            misses.set(m, (misses.get(m) ?? 0) + 1);
            if ((misses.get(m) ?? 0) > pauses) within = false;
          }
        }
        if (within) most = Math.max(most, shown);
      }
      return most;
    };
    const runs = kinds.map((_, i) => runEnding(i));
    return { current: runs.at(-1) ?? 0, best: Math.max(0, ...runs) };
  },
};

describe('dayPoints', () => {
  it('each done practice, partly done, feelings, notes and the full day', () => {
    expect(dayPoints(day(TODAY))).toBe(0);
    expect(dayPoints(day(TODAY, { done: 1 }))).toBe(POINTS.done);
    expect(dayPoints(day(TODAY, { done: 1, partial: 1, feelings: 2, notes: 1 }))).toBe(
      POINTS.done + POINTS.partial + 2 * POINTS.feeling + POINTS.note,
    );
    expect(dayPoints(day(TODAY, { done: 3 }))).toBe(3 * POINTS.done + POINTS.fullDay);
  });

  it('a rest day earns its own points; practice done anyway still counts, and a full day keeps its bonus', () => {
    expect(dayPoints(day(TODAY, { rest: true }))).toBe(POINTS.rest);
    expect(dayPoints(day(TODAY, { rest: true, done: 2 }))).toBe(POINTS.rest + 2 * POINTS.done);
    // Everything done, then a rest day taken: the full day's bonus stays (DECISIONS 2026-12-28).
    expect(dayPoints(day(TODAY, { rest: true, done: 3 }))).toBe(3 * POINTS.done + POINTS.fullDay);
  });

  it('a rest day after finishing everything never lowers the day (930 stays 930, not 925)', () => {
    const full = day(TODAY, { done: 3, feelings: 3, notes: 1 });
    expect(dayPoints({ ...full, rest: true })).toBe(dayPoints(full));
  });

  it('property: taking a rest day never lowers a day’s points', () => {
    fc.assert(
      fc.property(arbDay(TODAY), (d) => {
        expect(dayPoints({ ...d, rest: true })).toBeGreaterThanOrEqual(dayPoints({ ...d, rest: false }));
      }),
    );
  });

  it('nothing counts twice, and bad counts count as nothing', () => {
    expect(dayPoints(day(TODAY, { due: 1, done: 4, partial: 2, feelings: 9, notes: 9 }))).toBe(
      POINTS.done + POINTS.feeling + POINTS.note + POINTS.fullDay,
    );
    expect(dayPoints(day(TODAY, { due: 0, done: 2 }))).toBe(0);
    expect(dayPoints(day(TODAY, { due: NaN, done: Infinity, partial: -3 }))).toBe(0);
  });

  it('property: never negative, and one more tick, feeling or note never earns less', () => {
    fc.assert(
      fc.property(arbDay(TODAY), fc.constantFrom('done', 'partial', 'feelings', 'notes'), (d, key) => {
        expect(dayPoints(d)).toBeGreaterThanOrEqual(0);
        // One more practice due and ticked, or one more feeling or note on a tick already there.
        const more =
          key === 'done' || key === 'partial'
            ? { ...d, due: d.due + 1, [key]: d[key] + 1 }
            : { ...d, [key]: d[key] + 1 };
        const fullDayLost =
          key === 'partial' && d.due > 0 && d.done === d.due && !d.rest ? POINTS.fullDay : 0;
        expect(dayPoints(more)).toBeGreaterThanOrEqual(dayPoints(d) - fullDayLost);
      }),
    );
  });
});

describe('totalPoints', () => {
  it('days plus one reflection a week, however often it was saved', () => {
    const history = days(asLocalDate('2026-12-07'), 'xx');
    const total = totalPoints(history, [
      asLocalDate('2026-12-07'),
      asLocalDate('2026-12-09'),
      asLocalDate('2026-12-14'),
    ]);
    expect(total).toBe(2 * (3 * POINTS.done + POINTS.fullDay) + 2 * POINTS.reflection);
  });

  it('a repeated day counts once (its last row, as the streak reads it)', () => {
    const d = asLocalDate('2026-12-07');
    expect(totalPoints([day(d, { done: 3 }), day(d, { done: 1 })], [])).toBe(POINTS.done);
  });
});

describe('levels', () => {
  it('level 1 from 0, then 100, 250, 450, 700', () => {
    expect([1, 2, 3, 4, 5].map(levelFloor)).toEqual([0, 100, 250, 450, 700]);
    expect(levelOf(0)).toEqual({ level: 1, floor: 0, next: 100, progress: 0 });
    expect(levelOf(99).level).toBe(1);
    expect(levelOf(100).level).toBe(2);
    expect(levelOf(175)).toEqual({ level: 2, floor: 100, next: 250, progress: 0.5 });
  });

  it('bad or huge points never break it', () => {
    expect(levelOf(-5).level).toBe(1);
    expect(levelOf(NaN).level).toBe(1);
    expect(levelOf(Infinity).level).toBe(1);
    expect(levelOf(1e40)).toEqual(levelOf(MAX_POINTS));
  });

  it('property: exact at every boundary', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 600 }), (n) => {
        expect(levelOf(levelFloor(n)).level).toBe(n);
        expect(levelOf(levelFloor(n) - 1).level).toBe(n - 1);
      }),
    );
  });

  it('property: the level holds the points, and more points never lower it', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_POINTS - 5000 }),
        fc.integer({ min: 0, max: 5000 }),
        (p, more) => {
          const l = levelOf(p);
          expect(l.floor).toBeLessThanOrEqual(p);
          expect(p).toBeLessThan(l.next);
          expect(l.progress).toBeGreaterThanOrEqual(0);
          expect(l.progress).toBeLessThan(1);
          expect(levelOf(p + more).level).toBeGreaterThanOrEqual(l.level);
        },
      ),
    );
  });
});

describe('weekly streak', () => {
  const monday = asLocalDate('2026-11-16');

  it('weeks in a row hitting the target; a rest day counts as a day', () => {
    const history = days(monday, 'xxxxx..' + 'xxrxx..' + 'xxxxxx.' + 'x');
    expect(streakOf(history, monday, addDays(monday, 21), weekly())).toEqual({
      mode: 'weekly',
      current: 3,
      best: 3,
      todayCounts: false,
    });
  });

  it('a Monday, Wednesday and Friday plan reaches 5: days with nothing asked count too', () => {
    const history = days(monday, 'x-x-x--' + 'x-x-x--');
    expect(streakOf(history, monday, addDays(monday, 13), weekly())).toMatchObject({ current: 2 });
  });

  it('a week with nothing done never counts, even with nothing asked', () => {
    const history = days(monday, '-------' + '-------');
    expect(streakOf(history, monday, addDays(monday, 13), weekly())).toMatchObject({ current: 0, best: 0 });
  });

  it('a week short of the target starts it again; the best stays', () => {
    const history = days(monday, 'xxxxx..' + 'xxxxx..' + 'xxx....' + 'xxxxx..');
    expect(streakOf(history, monday, addDays(monday, 27), weekly())).toMatchObject({ current: 1, best: 2 });
  });

  it('a missing day reads as missed', () => {
    const history = days(monday, 'xxx__x.' + 'xxxxx');
    expect(streakOf(history, monday, addDays(monday, 11), weekly())).toMatchObject({ current: 1, best: 1 });
  });

  it('the week in progress never breaks it, and adds once it counts', () => {
    expect(streakOf(days(monday, 'xxxxx..' + '.'), monday, addDays(monday, 7), weekly())).toMatchObject({
      current: 1,
      todayCounts: false,
    });
    expect(streakOf(days(monday, 'xxxxx..' + 'xxxxx'), monday, addDays(monday, 11), weekly())).toMatchObject({
      current: 2,
      todayCounts: true,
    });
  });

  it('a first week started midweek asks for its share of the target', () => {
    const thursday = asLocalDate('2026-11-19');
    // 5 a week, four days left: 3 of them.
    expect(streakOf(days(thursday, 'xx.x'), thursday, addDays(thursday, 3), weekly())).toMatchObject({
      current: 1,
    });
    expect(streakOf(days(thursday, 'x..x'), thursday, addDays(thursday, 3), weekly())).toMatchObject({
      current: 0,
    });
  });

  it('the coach’s target: 3 days a week, or all 7; anything else is brought into range', () => {
    const history = days(monday, 'x.x.x..' + 'x.x....');
    const to = addDays(monday, 13);
    expect(streakOf(history, monday, to, weekly(3))).toMatchObject({ current: 1 });
    expect(streakOf(history, monday, to, weekly(7))).toMatchObject({ current: 0 });
    expect(streakOf(history, monday, to, weekly(0))).toEqual(streakOf(history, monday, to, weekly(1)));
    expect(streakOf(history, monday, to, weekly(9))).toEqual(streakOf(history, monday, to, weekly(7)));
    expect(streakOf(history, monday, to, weekly(NaN))).toEqual(streakOf(history, monday, to, weekly(5)));
  });
});

describe('daily streaks', () => {
  const start = asLocalDate('2026-11-28');

  it('days in a row; a rest day adds, a day with nothing asked keeps without adding', () => {
    expect(streakOf(days(start, 'xxr-x'), start, addDays(start, 4), daily)).toEqual({
      mode: 'daily',
      current: 4,
      best: 4,
      todayCounts: true,
    });
  });

  it('no programme yet: nothing to count', () => {
    expect(streakOf(days(start, '----------'), start, addDays(start, 9), daily)).toMatchObject({
      current: 0,
    });
  });

  it('a missing day reads as missed, never as kept', () => {
    expect(streakOf([], start, addDays(start, 30), daily)).toMatchObject({ current: 0, best: 0 });
    expect(streakOf(days(start, 'xx___x'), start, addDays(start, 5), daily)).toMatchObject({
      current: 1,
      best: 2,
    });
  });

  it('classic: a missed day starts it again', () => {
    expect(streakOf(days(start, 'xxx.xx'), start, addDays(start, 5), daily)).toMatchObject({
      current: 2,
      best: 3,
    });
  });

  it('today not yet done neither breaks nor adds', () => {
    expect(streakOf(days(start, 'xxx.'), start, addDays(start, 3), daily)).toMatchObject({
      current: 3,
      todayCounts: false,
    });
  });

  it('protected: pause days forgive missed days, a fresh allowance each month', () => {
    // 28 Nov – 6 Dec: two misses in November are forgiven, then two in December; a third is not, so
    // the run starts again after the first December miss (the misses forgiven are the ones that keep
    // it going: 3 and 5 December).
    const s = streakOf(days(start, 'x..x' + '..x' + '.x'), start, addDays(start, 8), protectedTwo);
    expect(s).toMatchObject({ mode: 'protected', current: 2, best: 3 });
    expect(streakOf(days(start, 'x..x' + '..x'), start, addDays(start, 6), protectedTwo)).toMatchObject({
      current: 3,
    });
  });

  it('protected: showing up early in a month never uses up the pause days a longer run needs', () => {
    const first = asLocalDate('2026-12-01');
    const one = { ...protectedTwo, pauseDays: 1 };
    const to = addDays(first, 7);
    // Missed 1 and 2 December: the run from the 3rd forgives the 4th.
    expect(streakOf(days(first, '..x.xxxx'), first, to, one)).toMatchObject({ current: 5, best: 5 });
    // Showing up on the 1st as well takes nothing away (spending the pause day on the 2nd would).
    expect(streakOf(days(first, 'x.x.xxxx'), first, to, one)).toMatchObject({ current: 5, best: 5 });
  });

  it('protected: misses before there is a streak spend no pause days; out-of-range pause days are brought in', () => {
    const first = asLocalDate('2026-12-01');
    const history = days(first, '..xxxxxxxxx.x');
    const to = addDays(first, 12);
    expect(streakOf(history, first, to, protectedTwo)).toMatchObject({ current: 10 });
    expect(streakOf(history, first, to, { ...protectedTwo, pauseDays: 9 })).toEqual(
      streakOf(history, first, to, { ...protectedTwo, pauseDays: 4 }),
    );
    expect(streakOf(history, first, to, { ...protectedTwo, pauseDays: NaN })).toEqual(
      streakOf(history, first, to, protectedTwo),
    );
  });

  it('none: no streak; before the first day: nothing yet', () => {
    expect(
      streakOf(days(start, 'xxx'), start, addDays(start, 2), { ...DEFAULT_SETTINGS, streak: 'none' }),
    ).toBeNull();
    expect(streakOf([], TODAY, addDays(TODAY, -1), DEFAULT_SETTINGS)).toEqual({
      mode: 'weekly',
      current: 0,
      best: 0,
      todayCounts: false,
    });
  });
});

describe('streak properties', () => {
  const start = asLocalDate('2026-10-07'); // a Wednesday: the first week is a short one
  const LENGTH = 70;
  const today = addDays(start, LENGTH - 1);
  const modes: GameSettings[] = [weekly(5), weekly(2), weekly(7), daily, protectedTwo];

  it('property: the classic daily streak matches the rule said another way', () => {
    fc.assert(
      fc.property(arbHistory(start, LENGTH), (history) => {
        expect(streakOf(history, start, today, daily)?.current).toBe(reference.daily(history, start, today));
      }),
    );
  });

  it('property: the weekly streak matches the rule said another way', () => {
    fc.assert(
      fc.property(arbHistory(start, LENGTH), fc.integer({ min: 1, max: 7 }), (history, target) => {
        expect(streakOf(history, start, today, weekly(target))?.current).toBe(
          reference.weekly(history, start, today, target),
        );
      }),
    );
  });

  it('property: protected and classic daily match the brute-force reference, across months', () => {
    fc.assert(
      fc.property(arbHistory(start, LENGTH), fc.integer({ min: 0, max: 4 }), (history, pauses) => {
        const s = streakOf(history, start, today, { ...protectedTwo, pauseDays: pauses }) as Streak;
        expect({ current: s.current, best: s.best }).toEqual(
          reference.protected(history, start, today, pauses),
        );
        const classic = streakOf(history, start, today, daily) as Streak;
        expect({ current: classic.current, best: classic.best }).toEqual(
          reference.protected(history, start, today, 0),
        );
      }),
      { numRuns: 60 },
    );
  });

  it('property: protected with no pause days is the classic streak; with pause days, never shorter', () => {
    fc.assert(
      fc.property(arbHistory(start, LENGTH), fc.integer({ min: 1, max: 4 }), (history, pauses) => {
        const classic = streakOf(history, start, today, daily) as Streak;
        const none = streakOf(history, start, today, { ...protectedTwo, pauseDays: 0 }) as Streak;
        const some = streakOf(history, start, today, { ...protectedTwo, pauseDays: pauses }) as Streak;
        expect([none.current, none.best]).toEqual([classic.current, classic.best]);
        expect(some.current).toBeGreaterThanOrEqual(classic.current);
        expect(some.best).toBeGreaterThanOrEqual(classic.best);
      }),
    );
  });

  it('property: never longer than the days or weeks since the start, and never negative', () => {
    fc.assert(
      fc.property(arbHistory(start, LENGTH), fc.constantFrom(...modes), (history, settings) => {
        const s = streakOf(history, start, today, settings) as Streak;
        const span = settings.streak === 'weekly' ? Math.ceil(LENGTH / 7) + 1 : LENGTH;
        expect(s.best).toBeLessThanOrEqual(span);
        expect(s.current).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it('property: showing up on one more day never shortens the streak', () => {
    fc.assert(
      fc.property(
        arbHistory(start, LENGTH),
        fc.integer({ min: 0, max: LENGTH - 1 }),
        fc.constantFrom(...modes),
        (history, i, settings) => {
          const d = addDays(start, i);
          const before = streakOf(history, start, today, settings) as Streak;
          const more = [...history.filter((h) => h.day !== d), day(d, { done: 1 })];
          const after = streakOf(more, start, today, settings) as Streak;
          expect(after.current).toBeGreaterThanOrEqual(before.current);
          expect(after.best).toBeGreaterThanOrEqual(before.best);
        },
      ),
    );
  });

  it('property: tomorrow, not done yet, takes nothing from a streak that counted today', () => {
    fc.assert(
      fc.property(arbHistory(start, LENGTH), fc.constantFrom(...modes), (history, settings) => {
        const next = addDays(today, 1);
        const shown = [...history.filter((h) => h.day !== today), day(today, { done: 1 })];
        const before = streakOf(shown, start, today, settings) as Streak;
        const after = streakOf([...shown, day(next)], start, next, settings) as Streak;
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

  it('each level and streak mark reached and not shown before', () => {
    const { cards, seen } = newMilestones({ points: 260, streak: streak(4) }, NOTHING_SEEN);
    expect(cards).toEqual([
      { kind: 'level', level: 2 },
      { kind: 'level', level: 3 },
      { kind: 'streak', mode: 'weekly', length: 2 },
      { kind: 'streak', mode: 'weekly', length: 4 },
    ]);
    expect(seen).toEqual({ level: 3, weekly: 4, daily: 0 });
  });

  it('an undo and a retick never show a card twice; a mark passed without a tick still shows', () => {
    const first = newMilestones({ points: 105, streak: streak(1) }, NOTHING_SEEN);
    expect(first.cards).toEqual([{ kind: 'level', level: 2 }]);
    const undone = newMilestones({ points: 95, streak: streak(1) }, first.seen);
    expect(undone.cards).toEqual([]);
    expect(newMilestones({ points: 105, streak: streak(1) }, undone.seen).cards).toEqual([]);
    expect(newMilestones({ points: 105, streak: streak(7, 'protected') }, undone.seen).cards).toEqual([
      { kind: 'streak', mode: 'protected', length: 7 },
    ]);
    expect(newMilestones({ points: 105, streak: null }, undone.seen).cards).toEqual([]);
  });

  it('property: showing what was returned leaves nothing more to show', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 400 }),
        fc.constantFrom<Streak['mode']>('weekly', 'daily', 'protected'),
        (points, length, mode) => {
          const { seen } = newMilestones({ points, streak: streak(length, mode) }, NOTHING_SEEN);
          expect(newMilestones({ points, streak: streak(length, mode) }, seen).cards).toEqual([]);
        },
      ),
    );
  });
});

describe('points as a practice is ticked', () => {
  const statuses: (TickStatus | null)[] = [null, 'partial', 'done'];

  it('a tick, a raise from partly done, a replay, and the full-day bonus on the last one', () => {
    const d = day(TODAY, { done: 1 });
    expect(pointsGained(d, withTick(d, null, 'done'))).toBe(POINTS.done);
    const partly = day(TODAY, { partial: 1 });
    expect(pointsGained(partly, withTick(partly, 'partial', 'done'))).toBe(POINTS.done - POINTS.partial);
    expect(pointsGained(d, withTick(d, 'done', 'done'))).toBe(0);
    expect(pointsGained(d, withTick(d, 'done', 'partial'))).toBe(0);
    const two = day(TODAY, { done: 2 });
    expect(pointsGained(two, withTick(two, null, 'done'))).toBe(POINTS.done + POINTS.fullDay);
  });

  it('a feeling saved, then a note added to it', () => {
    const d = day(TODAY, { done: 1 });
    const felt = withFeedback(d, null, { note: false });
    expect(pointsGained(d, felt)).toBe(POINTS.feeling);
    expect(pointsGained(felt, withFeedback(felt, { note: false }, { note: true }))).toBe(POINTS.note);
    expect(pointsGained(felt, withFeedback(felt, { note: true }, { note: true }))).toBe(0);
  });

  it('property: the points match the day as it really is afterwards', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 0, max: 3 }),
        fc.constantFrom(...statuses),
        fc.constantFrom<TickStatus>('done', 'partial'),
        (due, others, previous, status) => {
          // One practice's tick before and after; some of the day's other practices done.
          const otherDone = Math.min(others, due - 1);
          const state = (tick: TickStatus | null) =>
            day(TODAY, {
              due,
              done: otherDone + (tick === 'done' ? 1 : 0),
              partial: tick === 'partial' ? 1 : 0,
            });
          // The server keeps done once done, and otherwise takes the new tick.
          const truth = previous === 'done' ? 'done' : status;
          const before = state(previous);
          expect(withTick(before, previous, status)).toEqual(state(truth));
          expect(pointsGained(before, withTick(before, previous, status))).toBe(
            Math.max(0, dayPoints(state(truth)) - dayPoints(before)),
          );
        },
      ),
    );
  });
});

describe('streak on every day', () => {
  const start = asLocalDate('2026-10-07'); // a Wednesday: the first week is a short one
  const LENGTH = 70;
  const end = addDays(start, LENGTH - 1);
  const modes: GameSettings[] = [
    weekly(5),
    weekly(2),
    weekly(7),
    daily,
    protectedTwo,
    { ...protectedTwo, pauseDays: 0 },
  ];

  it('property: each day reads as streakOf with that day as today, in one pass', () => {
    fc.assert(
      fc.property(arbHistory(start, LENGTH), fc.constantFrom(...modes), (history, settings) => {
        const all = streakByDay(history, start, end, settings) as StreakDay[];
        expect(all).toHaveLength(LENGTH);
        all.forEach((s, i) => {
          const on = addDays(start, i);
          expect(s.day).toBe(on);
          expect(s.current).toBe(streakOf(history, start, on, settings)?.current);
          if (s.current > 0) {
            expect(s.since >= start && s.since <= s.until && s.until <= on).toBe(true);
          }
        });
      }),
    );
  });

  it('property: a daily run holds exactly its days shown up', () => {
    fc.assert(
      fc.property(arbHistory(start, LENGTH), fc.constantFrom(daily, protectedTwo), (history, settings) => {
        const rows = new Map(history.map((d) => [d.day, d]));
        for (const s of streakByDay(history, start, end, settings) as StreakDay[]) {
          if (s.current === 0) continue;
          let shown = 0;
          for (let d = s.since; d <= s.until; d = addDays(d, 1))
            if (reference.kind(rows.get(d)) === 'shown') shown += 1;
          expect(shown).toBe(s.current);
        }
      }),
    );
  });

  it('is nothing before the first day, and null with the streak off', () => {
    expect(streakByDay([], start, addDays(start, -1), daily)).toEqual([]);
    expect(streakByDay([], start, end, { ...DEFAULT_SETTINGS, streak: 'none' })).toBeNull();
  });
});

describe('the best streak worth its own line', () => {
  const s = (current: number, best: number): Streak => ({ mode: 'daily', current, best, todayCounts: false });
  it('shows the best only when it is longer than the streak standing now', () => {
    expect(bestToShow(s(3, 9))).toBe(9);
    expect(bestToShow(s(0, 4))).toBe(4);
    expect(bestToShow(s(9, 9))).toBeNull();
    expect(bestToShow(s(0, 0))).toBeNull();
    expect(bestToShow(null)).toBeNull();
  });
});
