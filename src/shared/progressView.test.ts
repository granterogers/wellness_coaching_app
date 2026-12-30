import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, levelOf, totalPoints, type GameSettings, type ProgressDay } from './points';
import {
  beganWithin,
  commonMood,
  dayMark,
  featuredMonth,
  feelingsFrom,
  feelingsInWords,
  feelingTrend,
  monthDays,
  monthOf,
  monthSummaries,
  monthSummary,
  moodOf,
  PAST_MONTHS,
  pastMonths,
  previousMonth,
  PROGRESS_WEEKS,
  twelveWeeks,
  weeklyFeelings,
  weeksFrom,
  weeksTotals,
  type FeelingEntry,
  type Month,
} from './progressView';
import { addDays, asLocalDate, isoDayOfWeek, isoWeekStart, type LocalDate } from './time';

const D = (s: string) => asLocalDate(s);
const M = (s: string) => s as Month;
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
/** Every day from `from` to `to`, made by `make`. */
const span = (from: LocalDate, to: LocalDate, make: (day: LocalDate, i: number) => ProgressDay) => {
  const out: ProgressDay[] = [];
  for (let day = from, i = 0; day <= to; day = addDays(day, 1), i++) out.push(make(day, i));
  return out;
};

const arbDate = fc.integer({ min: 0, max: 3000 }).map((n) => addDays(D('2024-01-01'), n));
const arbRow = (day: LocalDate) =>
  fc
    .record({
      due: fc.integer({ min: 0, max: 5 }),
      done: fc.integer({ min: 0, max: 5 }),
      partial: fc.integer({ min: 0, max: 5 }),
      rest: fc.boolean(),
    })
    .map((r) => row(day, r));

describe('dayMark', () => {
  const today = D('2026-12-30');
  const start = D('2026-10-01');
  it('leaves days ahead and before coaching unmarked', () => {
    expect(dayMark(row(D('2026-12-31'), { done: 2 }), D('2026-12-31'), start, today)).toBe('future');
    expect(dayMark(row(D('2026-09-30'), { done: 2 }), D('2026-09-30'), start, today)).toBe('before');
  });
  it('lights what was done, half lights what was partly done, and leaves the rest unlit', () => {
    const day = D('2026-12-01');
    expect(dayMark(row(day, { done: 2 }), day, start, today)).toBe('done');
    expect(dayMark(row(day, { done: 1 }), day, start, today)).toBe('partial');
    expect(dayMark(row(day, { partial: 2 }), day, start, today)).toBe('partial');
    expect(dayMark(row(day), day, start, today)).toBe('open');
    expect(dayMark(row(day, { due: 0 }), day, start, today)).toBe('free');
    expect(dayMark(undefined, day, start, today)).toBe('free');
  });
  it('marks a rest day, but showing up on it still lights', () => {
    const day = D('2026-12-01');
    expect(dayMark(row(day, { rest: true }), day, start, today)).toBe('rest');
    expect(dayMark(row(day, { rest: true, due: 0 }), day, start, today)).toBe('rest');
    expect(dayMark(row(day, { rest: true, done: 2 }), day, start, today)).toBe('done');
  });
  it('lights a tick on a day with nothing due (an ended programme)', () => {
    const day = D('2026-12-01');
    expect(dayMark(row(day, { due: 0, done: 1 }), day, start, today)).toBe('done');
  });
  it('reads damaged numbers as nothing', () => {
    const day = D('2026-12-01');
    expect(dayMark(row(day, { due: Number.NaN, done: -1 }), day, start, today)).toBe('free');
  });
});

describe('twelveWeeks', () => {
  it('covers twelve Monday-first weeks ending with this week, oldest first', () => {
    const today = D('2026-12-30');
    const weeks = twelveWeeks([], D('2026-01-01'), today);
    expect(weeks).toHaveLength(PROGRESS_WEEKS);
    expect(weeks[0]?.start).toBe(D('2026-10-12'));
    expect(weeks.at(-1)?.start).toBe(D('2026-12-28'));
    expect(weeks.map((w) => w.current)).toEqual([...Array<boolean>(11).fill(false), true]);
    expect(weeks.at(-1)?.days).toEqual(['free', 'free', 'free', 'future', 'future', 'future', 'future']);
  });
  it('counts the days practised and the rest days', () => {
    const today = D('2026-12-30');
    const days = [
      row(D('2026-12-28'), { done: 2 }),
      row(D('2026-12-29'), { rest: true }),
      row(D('2026-12-30'), { partial: 1 }),
      row(D('2026-12-21'), { done: 1 }),
    ];
    const weeks = twelveWeeks(days, D('2026-12-01'), today);
    expect(weeks.at(-1)).toMatchObject({ practised: 2, rested: 1 });
    expect(weeks.at(-1)?.days.slice(0, 3)).toEqual(['done', 'rest', 'partial']);
    expect(weeksTotals(weeks)).toEqual({ practised: 3, rested: 1 });
    // From the week coaching began (Tuesday 1 December), its Monday before it.
    expect(weeks).toHaveLength(5);
    expect(weeks[0]?.start).toBe(D('2026-11-30'));
    expect(weeks[0]?.days[0]).toBe('before');
  });
  it('a client who started yesterday sees this week alone, since they began', () => {
    const today = D('2026-12-16');
    const weeks = twelveWeeks([row(D('2026-12-15'), { done: 2 })], D('2026-12-15'), today);
    expect(weeks).toHaveLength(1);
    expect(weeks[0]).toMatchObject({ start: D('2026-12-14'), current: true, practised: 1 });
    expect(beganWithin(D('2026-12-15'), today)).toBe(true);
    // A start in the twelve weeks' first week, or before it, fills them all.
    expect(beganWithin(weeksFrom(today), today)).toBe(false);
    expect(beganWithin(addDays(weeksFrom(today), 6), today)).toBe(false);
    expect(twelveWeeks([], addDays(weeksFrom(today), 6), today)).toHaveLength(PROGRESS_WEEKS);
    expect(beganWithin(addDays(weeksFrom(today), 7), today)).toBe(true);
    expect(twelveWeeks([], weeksFrom(today), today)).toHaveLength(PROGRESS_WEEKS);
    // A start still to come (a date set ahead) keeps this week.
    expect(twelveWeeks([], D('2027-01-04'), today)).toHaveLength(1);
  });
  it('property: every week starts on a Monday, a week apart, and only practice lights', () => {
    fc.assert(
      fc.property(
        arbDate,
        fc.integer({ min: -120, max: 120 }),
        fc.array(fc.integer({ min: 0, max: 100 }), { maxLength: 40 }),
        (today, startOffset, offsets) => {
          const startedOn = addDays(today, startOffset);
          const days = offsets.map((o, i) => row(addDays(today, -o), { done: i % 3, partial: i % 2 }));
          const weeks = twelveWeeks(days, startedOn, today);
          const first = beganWithin(startedOn, today) ? isoWeekStart(startedOn) : weeksFrom(today);
          expect(weeks[0]?.start).toBe(first < isoWeekStart(today) ? first : isoWeekStart(today));
          expect(weeks.at(-1)?.current).toBe(true);
          weeks.forEach((w, i) => {
            expect(isoDayOfWeek(w.start)).toBe(1);
            expect(w.start).toBe(addDays(weeks[0]?.start as LocalDate, 7 * i));
            expect(w.days).toHaveLength(7);
            expect(w.practised).toBe(w.days.filter((d) => d === 'done' || d === 'partial').length);
          });
          const totals = weeksTotals(weeks);
          expect(totals.practised).toBeLessThanOrEqual(PROGRESS_WEEKS * 7);
          // Nothing after today or before the start is ever marked as anything but that.
          for (const w of weeks)
            w.days.forEach((mark, i) => {
              const day = addDays(w.start, i);
              if (day > today) expect(mark).toBe('future');
              else if (day < startedOn) expect(mark).toBe('before');
            });
        },
      ),
    );
  });
});

describe('feelings', () => {
  const today = D('2026-12-30');
  it('averages each week, oldest first, leaving weeks without one empty', () => {
    const feelings: FeelingEntry[] = [
      { day: D('2026-12-28'), mood: 4 },
      { day: D('2026-12-29'), mood: 5 },
      { day: D('2026-10-12'), mood: 2 },
      // Outside the window, or not a feeling: left out.
      { day: D('2026-10-11'), mood: 1 },
      { day: D('2026-12-31'), mood: 1 },
      { day: D('2026-12-20'), mood: 9 },
    ];
    const weeks = weeklyFeelings(feelings, today);
    expect(weeks).toHaveLength(PROGRESS_WEEKS);
    expect(weeks[0]).toBe(2);
    expect(weeks.at(-1)).toBe(4.5);
    expect(weeks.slice(1, -1).every((w) => w === null)).toBe(true);
  });
  it('rounds an average to the nearest feeling', () => {
    expect(moodOf(4.5)).toBe(5);
    expect(moodOf(4.49)).toBe(4);
    expect(moodOf(0)).toBe(1);
    expect(moodOf(9)).toBe(5);
  });
  it('names the feeling given most often, a tie going to the lighter', () => {
    expect(commonMood([])).toBeNull();
    expect(commonMood([3, 3, 4])).toBe(3);
    expect(commonMood([2, 4, 2, 4])).toBe(4);
    expect(commonMood([4, 2, 4, 2])).toBe(4);
    expect(commonMood([0, 6, 2.5])).toBeNull();
  });
  it('says lighter, the same or heavier only when both sides have feelings', () => {
    expect(feelingTrend([], [3])).toBeNull();
    expect(feelingTrend([3], [])).toBeNull();
    expect(feelingTrend([3, 3], [3, 4])).toBe('lighter');
    expect(feelingTrend([3, 3], [3, 3.2])).toBe('same');
    expect(feelingTrend([4], [3])).toBe('heavier');
  });
  it('puts the twelve weeks in words: most often, and the last four weeks against the eight before', () => {
    const feelings: FeelingEntry[] = [
      { day: D('2026-10-20'), mood: 3 },
      { day: D('2026-11-02'), mood: 3 },
      { day: D('2026-12-07'), mood: 4 },
      { day: D('2026-12-28'), mood: 4 },
      { day: D('2026-09-01'), mood: 1 },
    ];
    expect(feelingsInWords(feelings, today)).toEqual({ mood: 4, trend: 'lighter' });
    expect(feelingsInWords([], today)).toEqual({ mood: null, trend: null });
  });
  it('property: weekly averages stay within the feelings given', () => {
    fc.assert(
      fc.property(
        arbDate,
        fc.array(fc.record({ back: fc.integer({ min: 0, max: 100 }), mood: fc.integer({ min: 1, max: 5 }) })),
        (day, given) => {
          const feelings = given.map((g) => ({ day: addDays(day, -g.back), mood: g.mood }));
          for (const w of weeklyFeelings(feelings, day)) {
            if (w === null) continue;
            expect(w).toBeGreaterThanOrEqual(1);
            expect(w).toBeLessThanOrEqual(5);
          }
          const words = feelingsInWords(feelings, day);
          if (words.mood !== null) expect(feelings.map((f) => f.mood)).toContain(words.mood);
        },
      ),
    );
  });
});

describe('months', () => {
  it('knows each month’s first and last day, leap years included', () => {
    expect(monthDays(M('2026-12'))).toEqual({ from: D('2026-12-01'), to: D('2026-12-31') });
    expect(monthDays(M('2028-02'))).toEqual({ from: D('2028-02-01'), to: D('2028-02-29') });
    expect(monthDays(M('2026-02'))).toEqual({ from: D('2026-02-01'), to: D('2026-02-28') });
    expect(previousMonth(M('2027-01'))).toBe('2026-12');
    expect(monthOf(D('2026-12-30'))).toBe('2026-12');
  });
  it('lists the months before this one since coaching began, newest first, at most twelve', () => {
    expect(pastMonths(D('2026-10-15'), D('2026-12-30'))).toEqual(['2026-11', '2026-10']);
    expect(pastMonths(D('2026-12-02'), D('2026-12-30'))).toEqual([]);
    expect(pastMonths(D('2020-01-01'), D('2026-12-30'))).toHaveLength(PAST_MONTHS);
    expect(pastMonths(D('2020-01-01'), D('2026-12-30')).at(-1)).toBe('2025-12');
  });
  it('leads with the month just ended from the 1st to the 7th only', () => {
    expect(featuredMonth(D('2026-10-15'), D('2027-01-01'))).toBe('2026-12');
    expect(featuredMonth(D('2026-10-15'), D('2027-01-07'))).toBe('2026-12');
    expect(featuredMonth(D('2026-10-15'), D('2027-01-08'))).toBeNull();
    // Coaching began this month: no month to sum up yet.
    expect(featuredMonth(D('2027-01-02'), D('2027-01-03'))).toBeNull();
  });
  it('reads feelings back far enough for every month listed, and the one before it', () => {
    expect(feelingsFrom(D('2026-12-30'))).toBe(D('2025-11-01'));
  });

  const settings: GameSettings = { ...DEFAULT_SETTINGS, streak: 'daily' };
  it('sums up a month: days practised, practices, rest days, feelings, level and longest streak', () => {
    const startedOn = D('2026-10-20');
    const days = [
      // October: ten days of both practices.
      ...span(D('2026-10-20'), D('2026-10-29'), (d) => row(d, { done: 2 })),
      // November: practice on the first 5 days, a rest day, then 3 more, then quiet.
      ...span(D('2026-11-01'), D('2026-11-30'), (d, i) =>
        i < 5
          ? row(d, { done: 2 })
          : i === 5
            ? row(d, { rest: true, due: 0 })
            : i < 9
              ? row(d, { done: 1, partial: 1 })
              : row(d),
      ),
      // More done than due counts no more than was due.
      row(D('2026-12-01'), { due: 1, done: 3 }),
    ];
    const feelings: FeelingEntry[] = [
      { day: D('2026-10-21'), mood: 3 },
      { day: D('2026-10-22'), mood: 3 },
      { day: D('2026-11-02'), mood: 4 },
      { day: D('2026-11-03'), mood: 4 },
      { day: D('2026-11-04'), mood: 2 },
    ];
    const reflectionWeeks = [D('2026-10-26'), D('2026-11-02'), D('2026-12-07')];
    const november = monthSummary({
      month: M('2026-11'),
      days,
      reflectionWeeks,
      feelings,
      startedOn,
      settings,
    });
    expect(november).toMatchObject({
      month: '2026-11',
      daysPractised: 8,
      practices: 16,
      restDays: 1,
      mood: 4,
      // 3⅓ against October's 3.
      trend: 'lighter',
    });
    // October's run ended with the month's last two days (nothing recorded): November's own 5
    // days, the rest day (rest counts) and 3 more.
    expect(november.streak).toEqual({ mode: 'daily', length: 9 });
    // The level from everything up to 30 November (December's row and reflection aside).
    const sofar = days.filter((d) => d.day <= D('2026-11-30'));
    expect(november.level).toBe(levelOf(totalPoints(sofar, reflectionWeeks.slice(0, 2))).level);
    const december = monthSummary({
      month: M('2026-12'),
      days,
      reflectionWeeks,
      feelings,
      startedOn,
      settings,
    });
    expect(december).toMatchObject({ practices: 1, daysPractised: 1, mood: null, trend: null });
  });
  it('a month before coaching began counts nothing, and a streak turned off says nothing', () => {
    const startedOn = D('2026-11-15');
    const days = span(D('2026-11-01'), D('2026-11-30'), (d) => row(d, { done: 2 }));
    const summary = monthSummary({
      month: M('2026-11'),
      days,
      reflectionWeeks: [],
      feelings: [],
      startedOn,
      settings: { ...DEFAULT_SETTINGS, streak: 'none' },
    });
    expect(summary.daysPractised).toBe(16);
    expect(summary.streak).toBeNull();
    const weekly = monthSummary({
      month: M('2026-11'),
      days,
      reflectionWeeks: [],
      feelings: [],
      startedOn,
      settings: DEFAULT_SETTINGS,
    });
    expect(weekly.streak?.mode).toBe('weekly');
    const quiet = monthSummary({
      month: M('2026-10'),
      days,
      reflectionWeeks: [],
      feelings: [],
      startedOn,
      settings: DEFAULT_SETTINGS,
    });
    expect(quiet).toMatchObject({ daysPractised: 0, practices: 0, restDays: 0, streak: null, level: 1 });
  });
  it('property: a month’s figures never exceed its days, and the level never falls month to month', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2000 }).map((n) => addDays(D('2024-01-01'), n)),
        fc.integer({ min: 20, max: 90 }),
        fc.integer({ min: 0, max: 0xffff }),
        (startedOn, length, seed) => {
          const end = addDays(startedOn, length);
          const days = span(startedOn, end, (d, i) => {
            const n = (seed * (i + 7)) % 11;
            return row(d, { due: n % 4, done: n % 3, partial: n % 2, rest: n === 10 });
          });
          let level = 0;
          const months = pastMonths(startedOn, addDays(end, 31)).reverse();
          for (const month of months) {
            const s = monthSummary({ month, days, reflectionWeeks: [], feelings: [], startedOn, settings });
            const { from, to } = monthDays(month);
            const length = Number(to.slice(8)) - Number(from.slice(8)) + 1;
            expect(s.daysPractised).toBeLessThanOrEqual(length);
            expect(s.restDays).toBeLessThanOrEqual(length);
            expect(s.practices).toBeGreaterThanOrEqual(s.daysPractised);
            expect(s.level).toBeGreaterThanOrEqual(level);
            if (s.streak) expect(s.streak.length).toBeGreaterThan(0);
            level = s.level;
          }
        },
      ),
      { numRuns: 40 },
    );
  });
  it('property: a featured month is always the first month listed', () => {
    fc.assert(
      fc.property(arbDate, fc.integer({ min: 0, max: 400 }), (today, back) => {
        const startedOn = addDays(today, -back);
        const featured = featuredMonth(startedOn, today);
        if (featured !== null) expect(featured).toBe(pastMonths(startedOn, today)[0]);
        if (Number(today.slice(8)) > 7) expect(featured).toBeNull();
      }),
    );
  });
});

describe('dayMark, property', () => {
  it('lights a day exactly when something was done or partly done', () => {
    fc.assert(
      fc.property(
        arbDate.chain((day) => arbRow(day)),
        (r) => {
          const mark = dayMark(r, r.day, addDays(r.day, -1), addDays(r.day, 1));
          const lit = mark === 'done' || mark === 'partial';
          expect(lit).toBe(r.done + r.partial > 0);
          if (mark === 'rest') expect(r.rest).toBe(true);
          if (mark === 'open') expect(r.due).toBeGreaterThan(0);
        },
      ),
    );
  });
});

describe('a month’s streak is the month’s own', () => {
  const startedOn = D('2026-10-01');
  const october = span(D('2026-10-01'), D('2026-10-31'), (d) => row(d, { done: 2 }));
  const quietNovember = span(D('2026-11-01'), D('2026-11-30'), (d) => row(d));
  const daily: GameSettings = { ...DEFAULT_SETTINGS, streak: 'daily' };
  const of = (days: ProgressDay[], settings: GameSettings) =>
    monthSummary({ month: M('2026-11'), days, reflectionWeeks: [], feelings: [], startedOn, settings });

  it('a quiet month after a full one shows no streak, daily or weekly', () => {
    for (const settings of [daily, DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, streak: 'protected' as const }]) {
      expect(of([...october, ...quietNovember], settings)).toMatchObject({ daysPractised: 0, streak: null });
    }
  });

  it('a run carried into the month counts once the client shows up in it', () => {
    const firstDay = [row(D('2026-11-01'), { done: 1 }), ...quietNovember.slice(1)];
    // Daily: all of October and 1 November.
    expect(of([...october, ...firstDay], daily).streak).toEqual({ mode: 'daily', length: 32 });
    // Weekly: 1 November is a Sunday, so its week (and the four before, the first a short one) counts.
    expect(of([...october, ...firstDay], DEFAULT_SETTINGS).streak).toEqual({ mode: 'weekly', length: 5 });
  });

  it('a weekly run that ends before the month’s first day shown isn’t the month’s', () => {
    // October counted every week; November is quiet until a lone Thursday, its week not counting.
    const lone = quietNovember.map((d) => (d.day === D('2026-11-12') ? row(d.day, { done: 1 }) : d));
    expect(of([...october, ...lone], DEFAULT_SETTINGS).streak).toBeNull();
  });

  it('all the months at once read as each one alone', () => {
    const days = [
      ...october,
      ...span(D('2026-11-01'), D('2026-12-20'), (d, i) => row(d, { done: i % 4 === 0 ? 0 : 1 })),
    ];
    const months = pastMonths(startedOn, D('2026-12-21'));
    for (const settings of [daily, DEFAULT_SETTINGS]) {
      const input = { days, reflectionWeeks: [D('2026-10-05')], feelings: [], startedOn, settings };
      expect(monthSummaries(months, input)).toEqual(months.map((month) => monthSummary({ ...input, month })));
    }
  });

  it('twelve months of a two-year history take one pass, not one per day', () => {
    const from = D('2025-01-01');
    const to = D('2026-12-30');
    const days = span(from, to, (d, i) => row(d, { due: 3, done: i % 9 === 0 ? 0 : 2, feelings: 1 }));
    const months = pastMonths(from, to);
    expect(months).toHaveLength(PAST_MONTHS);
    for (const settings of [DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, streak: 'protected' as const }, daily]) {
      const input = { days, reflectionWeeks: [], feelings: [], startedOn: from, settings };
      expect(monthSummaries(months, input)).toHaveLength(PAST_MONTHS); // warm up
      // The quickest of three, so a busy machine's pause doesn't count as the work.
      let took = Infinity;
      for (let run = 0; run < 3; run++) {
        const started = performance.now();
        monthSummaries(months, input);
        took = Math.min(took, performance.now() - started);
      }
      // A replay per day took about a second on a desktop; one pass takes about 20 ms (300 leaves
      // room for a slow runner under coverage).
      expect(took).toBeLessThan(300);
    }
  });
});
