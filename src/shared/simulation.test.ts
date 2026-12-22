// 90-day simulation (brief §19.2 layer 11), the pure-rules half: the scenario of
// supabase/tests/053_simulation_90d.sql run through src/shared's cadence, consistency, time-zone and
// flag rules at noon local on each of the 90 days, with time moving across a UK clock change (day 31),
// a mid-programme revision (made on day 45, from day 47) and a move from London to New York (day 61,
// 20:30 London). It runs over two windows, one with the spring change and one with the autumn one.
// What is expected is worked out from the scenario's day numbers, never from instants and zones, so
// the zone handling is checked rather than repeated.
import { describe, expect, it } from 'vitest';
import { consistency, dueItems, type Schedule, type ScheduleItem, type Tick } from './cadence';
import { attentionFlags, type ClientSummary, type FlagKind, type SummaryDay } from './flags';
import { addDays, asLocalDate, isoDayOfWeek, localDateIn, type LocalDate } from './time';

const LONDON = 'Europe/London';
const NEW_YORK = 'America/New_York';
const REST = new Set([11, 34, 62]);
/** Nothing done: Thursday to Monday (days 21-25), and a Monday and Tuesday (days 74-75). */
const GAP = (n: number) => (n >= 21 && n <= 25) || n === 74 || n === 75;

/** The instant a wall-clock time falls on in a zone (no wall time used here is skipped or repeated). */
function instant(day: LocalDate, hhmm: string, timeZone: string): Date {
  const guess = new Date(`${day}T${hhmm}:00Z`);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(guess);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return new Date(guess.getTime() - (asUtc - guess.getTime()));
}

/** ISO week number, worked out by hand (the Thursday of the week decides the year). */
function isoWeekNumber(day: LocalDate): number {
  const d = new Date(`${day}T00:00:00Z`);
  const thursday = new Date(d.getTime() + (4 - (((d.getUTCDay() + 6) % 7) + 1)) * 86_400_000);
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((thursday.getTime() - jan1) / 86_400_000 / 7) + 1;
}

function scenario(day1: LocalDate) {
  const dn = (n: number): LocalDate => addDays(day1, n - 1);
  const moveAt = instant(dn(61), '20:30', LONDON);
  /** Where the client is at a local time of a day: London until the move, New York after it. */
  const at = (n: number, hhmm: string): { when: Date; zone: string } => {
    const inLondon = instant(dn(n), hhmm, LONDON);
    return inLondon < moveAt
      ? { when: inLondon, zone: LONDON }
      : { when: instant(dn(n), hhmm, NEW_YORK), zone: NEW_YORK };
  };
  const programme = { id: 'p', status: 'active' as const, startsOn: dn(1), endsOn: dn(90) };
  const a1: ScheduleItem = {
    id: 'a1',
    programmeId: 'p',
    practiceId: 'morning',
    cadence: 'daily',
    daysOfWeek: null,
    timesPerWeek: null,
    timeOfDay: 'morning',
    sortOrder: 1,
    validFrom: dn(1),
    validTo: null,
  };
  // Revised on day 45 at 12:00 London: from the day after the latest date on earth (day 47).
  const a2: ScheduleItem = {
    ...a1,
    id: 'a2',
    cadence: 'specific_days',
    daysOfWeek: [1, 3, 5],
    validFrom: dn(47),
  };
  const b: ScheduleItem = {
    ...a1,
    id: 'b',
    practiceId: 'evening',
    cadence: 'weekdays',
    timeOfDay: 'evening',
    sortOrder: 2,
  };
  const revisedAt = instant(dn(45), '12:00', LONDON);

  /** The scenario's own answer: what's due on day n (rest days included: cadences don't know them). */
  const dueOn = (n: number): string[] => {
    const dow = isoDayOfWeek(dn(n));
    const morning = n < 47 ? 'a1' : [1, 3, 5].includes(dow) ? 'a2' : null;
    return [morning, dow <= 5 ? 'b' : null].filter((x): x is string => x !== null);
  };

  /**
   * Everything the client does: ticks, rest days at 07:00, reflections at 17:00 on Sundays of even ISO
   * weeks. All of it counts for the last-active time handed to attentionFlags, as the roster's
   * last_active_at does: that choice is the roster query's, so this half takes it as given.
   */
  const acts: { n: number; kind: 'tick' | 'rest' | 'reflection'; item?: string; hhmm: string; when: Date }[] =
    [];
  for (let n = 1; n <= 90; n++) {
    if (REST.has(n)) acts.push({ n, kind: 'rest', hhmm: '07:00', when: at(n, '07:00').when });
    if (isoDayOfWeek(dn(n)) === 7 && isoWeekNumber(dn(n)) % 2 === 0)
      acts.push({ n, kind: 'reflection', hhmm: '17:00', when: at(n, '17:00').when });
    if (GAP(n) || REST.has(n)) continue;
    for (const item of dueOn(n)) {
      if (item !== 'b' && n % 7 === 0) continue;
      const hhmm = item === 'b' ? (n % 2 === 0 ? '18:00' : '21:00') : '08:00';
      acts.push({ n, kind: 'tick', item, hhmm, when: at(n, hhmm).when });
    }
  }
  const ticks = acts.filter((a) => a.kind === 'tick');

  const scheduleAt = (now: Date): Schedule => {
    const items = now >= revisedAt ? [{ ...a1, validTo: dn(47) }, a2, b] : [a1, b];
    const held: Tick[] = ticks
      .filter((t) => t.when <= now)
      .map((t) => ({ itemId: t.item ?? '', scheduledFor: dn(t.n) }));
    return { programmes: [programme], items, ticks: held };
  };

  /** The roster's flags at noon local on day n, through the shared rules. */
  const flagsAtNoon = (n: number): FlagKind[] => {
    const { when: now, zone } = at(n, '12:00');
    const schedule = scheduleAt(now);
    const days: SummaryDay[] = [];
    for (let m = Math.max(1, n - 27); m <= n; m++) {
      days.push({
        day: dn(m),
        due: dueItems(schedule, dn(m), true).length,
        done: schedule.ticks.filter((t) => t.scheduledFor === dn(m)).length,
        rest: REST.has(m),
        moodSum: 0,
        moodCount: 0,
      });
    }
    const last = acts
      .filter((a) => a.when <= now)
      .sort((x, y) => x.when.getTime() - y.when.getTime())
      .at(-1);
    const summary: ClientSummary = {
      status: 'active',
      invitedAt: instant(dn(-6), '09:00', LONDON).toISOString(),
      today: localDateIn(now, zone),
      timeZone: zone,
      programmeId: 'p',
      programmeStartsOn: dn(1),
      programmeEndsOn: dn(90),
      startedOn: dn(-5),
      healthConsent: true,
      seesLogs: true,
      lastActiveAt: last ? last.when.toISOString() : null,
      days,
      unheardVoiceNotes: 0,
      healthUpdated: false,
    };
    return attentionFlags(summary, now);
  };

  /** The scenario's answer, in day numbers only. */
  const expectedFlags = (n: number): FlagKind[] => {
    const lastDay = Math.max(
      -5,
      ...acts.filter((a) => a.n < n || (a.n === n && a.hhmm < '12:00')).map((a) => a.n),
    );
    const monday = n - (isoDayOfWeek(dn(n)) - 1);
    let due = 0;
    let did = 0;
    for (let m = Math.max(1, monday); m < n; m++) {
      if (REST.has(m)) continue;
      due += dueOn(m).length;
      did += ticks.filter((t) => t.n === m).length;
    }
    const flags: FlagKind[] = [];
    if (n - lastDay >= 2) flags.push('inactive');
    if (isoDayOfWeek(dn(n)) >= 3 && due > 0 && did / due < 0.5) flags.push('week');
    return flags;
  };

  return { dn, at, dueOn, ticks, scheduleAt, flagsAtNoon, expectedFlags };
}

describe.each([
  ['spring', asLocalDate('2026-02-27'), [8, 7], 12], // the UK clocks go forward on 2026-03-29, day 31
  ['autumn', asLocalDate('2026-09-25'), [7, 8], 13], // and back on 2026-10-25, day 31
] as const)(
  '90 days of one client through the shared rules (%s clock change)',
  (_season, day1, utcHours, newYorkHour) => {
    const s = scenario(day1);

    it('each tick lands on its own local day, across the clock change and the move', () => {
      expect(isoDayOfWeek(s.dn(31))).toBe(7);
      const wrong = s.ticks.filter((t) => localDateIn(t.when, s.at(t.n, t.hhmm).zone) !== s.dn(t.n));
      expect(wrong).toEqual([]);
      // 08:00 London, a day either side of the change, in UTC.
      expect([s.at(30, '08:00').when.getUTCHours(), s.at(32, '08:00').when.getUTCHours()]).toEqual(utcHours);
      // 08:00 New York after the move: 12:00 UTC in May (EDT), 13:00 in December (EST).
      expect(s.at(70, '08:00').when.getUTCHours()).toBe(newYorkHour);
    });

    it('what is due each day follows the cadences, the revision applying from day 47', () => {
      const wrong: string[] = [];
      for (let n = 1; n <= 90; n++) {
        const got = dueItems(s.scheduleAt(s.at(n, '12:00').when), s.dn(n)).map((i) => i.id);
        if (got.join() !== s.dueOn(n).join())
          wrong.push(`day ${String(n)}: ${got.join()} not ${s.dueOn(n).join()}`);
      }
      expect(wrong).toEqual([]);
      // Day 46 still has the daily version (the revision made on day 45 starts on day 47).
      expect(dueItems(s.scheduleAt(s.at(46, '12:00').when), s.dn(46)).map((i) => i.id)).toContain('a1');
    });

    it('consistency over the 90 days and over each trailing week leaves rest days out', () => {
      const rest = new Set([...REST].map(s.dn));
      const practised = (from: number, to: number) => {
        let p = 0;
        let d = 0;
        for (let n = from; n <= to; n++) {
          if (REST.has(n) || s.dueOn(n).length === 0) continue;
          d++;
          if (s.ticks.some((t) => t.n === n)) p++;
        }
        return { practisedDays: p, scheduledDays: d };
      };
      expect(consistency(s.scheduleAt(s.at(91, '00:30').when), rest, s.dn(1), s.dn(90))).toEqual(
        practised(1, 90),
      );
      const wrong: number[] = [];
      for (let n = 7; n <= 90; n++) {
        const got = consistency(s.scheduleAt(s.at(n, '23:59').when), rest, s.dn(n - 6), s.dn(n));
        if (JSON.stringify(got) !== JSON.stringify(practised(n - 6, n))) wrong.push(n);
      }
      expect(wrong).toEqual([]);
    });

    it('the roster flags inactivity and a thin week exactly when the scenario says, at noon each day', () => {
      const wrong: string[] = [];
      for (let n = 1; n <= 90; n++) {
        const got = s.flagsAtNoon(n).join();
        const want = s.expectedFlags(n).join();
        if (got !== want) wrong.push(`day ${String(n)}: ${got || '-'} not ${want || '-'}`);
      }
      expect(wrong).toEqual([]);
    });

    it('the gaps show on the roster, and a rest day is not inactivity', () => {
      const flagged = (kind: FlagKind) =>
        Array.from({ length: 90 }, (_, i) => i + 1).filter((n) => s.flagsAtNoon(n).includes(kind));
      const inactive = flagged('inactive');
      // The long gap: from its second day until the first practice after it, except the day after a
      // reflection written on its Sunday (day 24, in an even ISO week), which counts as activity.
      const wroteOn24 = isoWeekNumber(s.dn(24)) % 2 === 0;
      const gapDays = [21, 22, 23, 24, 25, 26].map((n) => inactive.includes(n));
      expect(gapDays).toEqual([false, true, true, true, !wroteOn24, false]);
      // The day after a rest day with nothing done before noon (no morning practice on days 35 and 63):
      // given a last-active time that counts the rest day, not inactivity.
      expect(inactive).not.toContain(35);
      expect(inactive).not.toContain(63);
      // The short gap, Monday and Tuesday: inactive on the Tuesday, a thin week on the Wednesday and
      // Thursday (0 of 3, then 2 of 5), not on the Friday (3 of 6).
      expect(inactive).toContain(75);
      expect(flagged('week').filter((n) => n >= 74 && n <= 80)).toEqual([76, 77]);
    });
  },
);
