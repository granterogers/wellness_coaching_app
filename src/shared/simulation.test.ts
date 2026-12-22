// 90-day simulation (brief §19.2 layer 11), the pure-rules half: the scenario of
// supabase/heavy/simulation_90d.sql run through src/shared's cadence, consistency, time-zone and
// flag rules, at noon local on each of the 90 days, with time moving across a UK clock change
// (day 31), a mid-programme revision (day 45) and a move from London to New York (day 61, 20:30
// London). What is expected is worked out from the scenario's day numbers, never from instants and
// zones, so the zone handling is checked rather than repeated.
import { describe, expect, it } from 'vitest';
import { consistency, dueItems, type Schedule, type ScheduleItem, type Tick } from './cadence';
import { attentionFlags, type ClientSummary, type SummaryDay } from './flags';
import { addDays, asLocalDate, isoDayOfWeek, localDateIn, type LocalDate } from './time';

const DAY1 = asLocalDate('2026-09-25'); // the UK clocks go back on 2026-10-25, day 31
const LONDON = 'Europe/London';
const NEW_YORK = 'America/New_York';
const REST = new Set([11, 34, 62]);
const GAP = (n: number) => n >= 21 && n <= 25;

const dn = (n: number): LocalDate => addDays(DAY1, n - 1);

/** The instant a wall-clock time falls on in a zone (no wall time here is skipped or repeated). */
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

const MOVE_AT = instant(dn(61), '20:30', LONDON);
/** Where the client is at a local time of a day: London until the move, New York after it. */
function at(n: number, hhmm: string): { when: Date; zone: string } {
  const inLondon = instant(dn(n), hhmm, LONDON);
  return inLondon < MOVE_AT
    ? { when: inLondon, zone: LONDON }
    : { when: instant(dn(n), hhmm, NEW_YORK), zone: NEW_YORK };
}

const programme = { id: 'p', status: 'active' as const, startsOn: dn(1), endsOn: dn(90) };
const A1: ScheduleItem = {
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
const A2: ScheduleItem = {
  ...A1,
  id: 'a2',
  cadence: 'specific_days',
  daysOfWeek: [1, 3, 5],
  validFrom: dn(46),
};
const B: ScheduleItem = {
  ...A1,
  id: 'b',
  practiceId: 'evening',
  cadence: 'weekdays',
  timeOfDay: 'evening',
  sortOrder: 2,
};
const REVISED_AT = instant(dn(45), '12:00', LONDON);

/** The scenario's own answer: what's due on day n (rest days included, as the cadences don't know them). */
function dueOn(n: number): string[] {
  const dow = isoDayOfWeek(dn(n));
  const morning = n < 46 ? 'a1' : [1, 3, 5].includes(dow) ? 'a2' : null;
  return [morning, dow <= 5 ? 'b' : null].filter((x): x is string => x !== null);
}

interface Done {
  n: number;
  item: string;
  when: Date;
}
const done: Done[] = [];
for (let n = 1; n <= 90; n++) {
  if (GAP(n) || REST.has(n)) continue;
  for (const item of dueOn(n)) {
    if (item !== 'b' && n % 7 === 0) continue;
    const hhmm = item === 'b' ? (n % 2 === 0 ? '18:00' : '21:00') : '08:00';
    done.push({ n, item, when: at(n, hhmm).when });
  }
}

/** Everything the app would hold at an instant. */
function scheduleAt(now: Date): Schedule {
  const revised = now >= REVISED_AT;
  const items = revised ? [{ ...A1, validTo: dn(46) }, A2, B] : [A1, B];
  const ticks: Tick[] = done
    .filter((d) => d.when <= now)
    .map((d) => ({ itemId: d.item, scheduledFor: dn(d.n) }));
  return { programmes: [programme], items, ticks };
}

describe('90 days of one client, through the shared rules', () => {
  it('each tick lands on its own local day, across the clock change and the move', () => {
    const wrong = done.filter((d) => localDateIn(d.when, d.when < MOVE_AT ? LONDON : NEW_YORK) !== dn(d.n));
    expect(wrong).toEqual([]);
    // The same wall time is an hour apart in UTC either side of the change.
    expect(at(30, '08:00').when.getUTCHours()).toBe(7);
    expect(at(32, '08:00').when.getUTCHours()).toBe(8);
  });

  it('what is due each day follows the cadences, the revision applying from day 46', () => {
    const wrong: string[] = [];
    for (let n = 1; n <= 90; n++) {
      const got = dueItems(scheduleAt(at(n, '12:00').when), dn(n)).map((i) => i.id);
      if (got.join() !== dueOn(n).join())
        wrong.push(`day ${String(n)}: ${got.join()} not ${dueOn(n).join()}`);
    }
    expect(wrong).toEqual([]);
  });

  it('consistency over the 90 days and over each trailing week leaves rest days out', () => {
    const end = scheduleAt(at(91, '00:30').when);
    const rest = new Set([...REST].map(dn));
    const practised = (from: number, to: number) => {
      let p = 0;
      let s = 0;
      for (let n = from; n <= to; n++) {
        if (REST.has(n) || dueOn(n).length === 0) continue;
        s++;
        if (done.some((d) => d.n === n)) p++;
      }
      return { practisedDays: p, scheduledDays: s };
    };
    expect(consistency(end, rest, dn(1), dn(90))).toEqual(practised(1, 90));
    const wrong: number[] = [];
    for (let n = 7; n <= 90; n++) {
      const got = consistency(scheduleAt(at(n, '23:59').when), rest, dn(n - 6), dn(n));
      if (JSON.stringify(got) !== JSON.stringify(practised(n - 6, n))) wrong.push(n);
    }
    expect(wrong).toEqual([]);
  });

  it('the coach is flagged for inactivity and a thin week exactly when the scenario says, at noon each day', () => {
    const wrong: string[] = [];
    for (let n = 1; n <= 90; n++) {
      const { when: now, zone } = at(n, '12:00');
      const schedule = scheduleAt(now);
      const today = localDateIn(now, zone);
      const days: SummaryDay[] = [];
      for (let m = Math.max(1, n - 27); m <= n; m++) {
        days.push({
          day: dn(m),
          due: dueItems(schedule, dn(m), true).length,
          done: schedule.ticks.filter((t) => t.scheduledFor === dn(m)).length,
          rest: REST.has(m) && dn(m) <= today,
          moodSum: 0,
          moodCount: 0,
        });
      }
      const last = done.filter((d) => d.when <= now).at(-1);
      const summary: ClientSummary = {
        status: 'active',
        invitedAt: instant(addDays(DAY1, -7), '09:00', LONDON).toISOString(),
        today,
        timeZone: zone,
        programmeId: 'p',
        programmeStartsOn: dn(1),
        programmeEndsOn: dn(90),
        startedOn: addDays(DAY1, -6),
        healthConsent: true,
        seesLogs: true,
        lastActiveAt: last ? last.when.toISOString() : null,
        days,
        unheardVoiceNotes: 0,
        healthUpdated: false,
      };
      const got = attentionFlags(summary, now);

      // The scenario's answer, in day numbers: the last day something was done by noon today.
      const lastDay = Math.max(
        -6,
        ...done.filter((d) => d.n < n || (d.n === n && d.item !== 'b')).map((d) => d.n),
      );
      const inactive = n - lastDay >= 2;
      const monday = n - (isoDayOfWeek(dn(n)) - 1);
      let due = 0;
      let did = 0;
      for (let m = Math.max(1, monday); m < n; m++) {
        if (REST.has(m)) continue;
        due += dueOn(m).length;
        did += done.filter((d) => d.n === m).length;
      }
      const thinWeek = isoDayOfWeek(dn(n)) >= 3 && due > 0 && did / due < 0.5;
      const want = [...(inactive ? ['inactive'] : []), ...(thinWeek ? ['week'] : [])];
      if (got.join() !== want.join())
        wrong.push(`day ${String(n)}: ${got.join() || '-'} not ${want.join() || '-'}`);
    }
    expect(wrong).toEqual([]);
  });

  it('the gap shows: flagged inactive from its second day until the first practice after it', () => {
    const inactiveAtNoon = (n: number) => {
      const { when, zone } = at(n, '12:00');
      const last = done.filter((d) => d.when <= when).at(-1);
      if (!last) return null;
      const idle =
        (Date.parse(localDateIn(when, zone)) - Date.parse(localDateIn(last.when, zone))) / 86_400_000;
      return idle >= 2;
    };
    expect([20, 21, 22, 23, 24, 25, 26].map(inactiveAtNoon)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
      false,
    ]);
  });
});
