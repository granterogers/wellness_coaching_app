import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LinkStatus } from './flags';
import {
  ACTIVITY_WINDOW_DAYS,
  SPARK_DAYS,
  buildRoster,
  lastActive,
  programmeState,
  sparkTotals,
  type RosterRow,
  type SparkDay,
} from './roster';
import { summaryFromRow } from './flags';
import { addDays, asLocalDate } from './time';

const TODAY = asLocalDate('2026-12-16'); // a Wednesday
const NOW = new Date('2026-12-16T12:00:00Z');

function row(over: Partial<RosterRow> = {}): RosterRow {
  return {
    client_id: 'c',
    full_name: 'Client',
    timezone: 'Europe/London',
    status: 'active',
    invited_at: '2026-11-01T09:00:00Z',
    started_on: '2026-11-02',
    today: TODAY,
    programme_id: 'p',
    programme_starts_on: '2026-11-02',
    programme_ends_on: '2027-01-30',
    health_consent: true,
    sees_logs: true,
    last_active_at: '2026-12-16T08:00:00Z',
    days: Array.from({ length: 28 }, (_, i) => ({
      day: addDays(TODAY, i - 27),
      due: 2,
      done: 2,
      rest: false,
      mood_sum: 4,
      mood_count: 1,
    })),
    unheard_voice_notes: 0,
    health_updated: false,
    ...over,
  };
}

describe('buildRoster', () => {
  it('sorts current clients by flag urgency, then name, and keeps past ones apart', () => {
    const roster = buildRoster(
      [
        row({ client_id: 'b', full_name: 'Bea' }),
        row({ client_id: 'a', full_name: 'Ana' }),
        row({ client_id: 'v', full_name: 'Vic', unheard_voice_notes: 1 }),
        row({ client_id: 'k', full_name: 'Kit', health_consent: false, sees_logs: false, days: [] }),
        row({ client_id: 'z', full_name: 'Zoe', status: 'ended' }),
        row({ client_id: 'y', full_name: 'Yan', status: 'ended' }),
        row({ client_id: 'w', full_name: 'Wes', status: 'withdrawn' }),
      ],
      NOW,
    );
    expect(roster.current.map((e) => e.id)).toEqual(['k', 'v', 'a', 'b']);
    expect(roster.past.map((e) => e.id)).toEqual(['y', 'z']);
    expect(roster.current[0]?.flags).toEqual(['consent']);
  });

  it('a client without a name sorts as an empty name', () => {
    const roster = buildRoster(
      [row({ client_id: 'n', full_name: 'Nia' }), row({ client_id: 'x', full_name: null })],
      NOW,
    );
    expect(roster.current.map((e) => e.id)).toEqual(['x', 'n']);
    const past = buildRoster(
      [
        row({ client_id: 'n', full_name: 'Nia', status: 'ended' }),
        row({ client_id: 'x', full_name: null, status: 'ended' }),
      ],
      NOW,
    );
    expect(past.past.map((e) => e.id)).toEqual(['x', 'n']);
  });

  it('two clients with the same name keep one order, by id', () => {
    const a = row({ client_id: 'a1', full_name: 'Sam' });
    const b = row({ client_id: 'b2', full_name: 'Sam' });
    expect(buildRoster([b, a], NOW).current.map((e) => e.id)).toEqual(['a1', 'b2']);
    expect(buildRoster([a, b], NOW).current.map((e) => e.id)).toEqual(['a1', 'b2']);
  });

  it('names sort in the language given', () => {
    // Spanish files Ñ after N; English sorts it with N.
    const rows = [row({ client_id: 'z', full_name: 'Nz' }), row({ client_id: 'n', full_name: 'Ña' })];
    expect(buildRoster(rows, NOW, 'es').current.map((e) => e.id)).toEqual(['z', 'n']);
    expect(buildRoster(rows, NOW, 'en').current.map((e) => e.id)).toEqual(['n', 'z']);
  });

  it('gives the programme day, last activity and the last 14 days', () => {
    const [entry] = buildRoster([row({ last_active_at: '2026-12-13T08:00:00Z' })], NOW).current;
    expect(entry?.programme).toEqual({ phase: 'running', day: 45, length: 90 });
    expect(entry?.lastActive).toEqual({ kind: 'days', days: 3 });
    expect(entry?.spark).toHaveLength(SPARK_DAYS);
    expect(entry?.spark[0]?.day).toBe(addDays(TODAY, -13));
    expect(entry?.spark.at(-1)).toEqual({
      day: TODAY,
      due: 2,
      done: 2,
      rest: false,
      mood: 4,
      moodSum: 4,
      moodCount: 1,
    });
  });

  it('no programme, no activity yet, no data: nothing made up', () => {
    const [entry] = buildRoster(
      [
        row({
          programme_id: null,
          programme_starts_on: null,
          programme_ends_on: null,
          last_active_at: null,
          started_on: '2026-12-10',
          days: [],
        }),
      ],
      NOW,
    ).current;
    expect(entry?.programme).toBeNull();
    expect(entry?.lastActive).toEqual({ kind: 'never' });
    expect(entry?.spark).toEqual([]);
  });

  it('caps done at due and averages a day’s feelings', () => {
    const days = row().days.map((d, i) =>
      i === 27 ? { ...d, due: 1, done: 3, mood_sum: 7, mood_count: 2 } : d,
    );
    const [entry] = buildRoster([row({ days })], NOW).current;
    expect(entry?.spark.at(-1)).toMatchObject({ due: 1, done: 1, mood: 3.5 });
  });
});

describe('programmeState', () => {
  const state = (starts: string | null, ends: string | null, id: string | null = 'p') =>
    programmeState(
      summaryFromRow(row({ programme_id: id, programme_starts_on: starts, programme_ends_on: ends })),
    );

  it('before its start: how many days until it starts', () => {
    expect(state('2026-12-20', '2027-03-19')).toEqual({ phase: 'upcoming', startsIn: 4 });
  });

  it('its first and last days are day 1 and day N', () => {
    expect(state('2026-12-16', '2026-12-25')).toEqual({ phase: 'running', day: 1, length: 10 });
    expect(state('2026-12-07', '2026-12-16')).toEqual({ phase: 'running', day: 10, length: 10 });
  });

  it('after its end: finished, never "day 91 of 90"', () => {
    expect(state('2026-09-01', '2026-12-15')).toEqual({ phase: 'finished' });
  });

  it('no programme, or no dates: none', () => {
    expect(state(null, null, null)).toBeNull();
    expect(state('2026-12-01', null)).toBeNull();
  });
});

describe('lastActive', () => {
  const last = (over: Partial<RosterRow>) => lastActive(summaryFromRow(row(over)));

  it('activity in the window: local days since, in the client’s zone', () => {
    // 23:30 in London on the 15th is the 16th in Madrid.
    expect(last({ last_active_at: '2026-12-15T23:30:00Z' })).toEqual({ kind: 'days', days: 1 });
    expect(last({ last_active_at: '2026-12-15T23:30:00Z', timezone: 'Europe/Madrid' })).toEqual({
      kind: 'days',
      days: 0,
    });
  });

  it('a device clock ahead never shows activity in the future', () => {
    expect(last({ last_active_at: '2026-12-17T09:00:00Z' })).toEqual({ kind: 'days', days: 0 });
  });

  it('nothing yet: "never" while coaching is young, "not in the window" after', () => {
    const young = addDays(TODAY, -ACTIVITY_WINDOW_DAYS);
    const old = addDays(TODAY, -ACTIVITY_WINDOW_DAYS - 1);
    expect(last({ last_active_at: null, started_on: young })).toEqual({ kind: 'never' });
    expect(last({ last_active_at: null, started_on: old })).toEqual({ kind: 'beyond' });
    expect(last({ last_active_at: null, started_on: null })).toEqual({ kind: 'never' });
  });

  it('nothing the coach may see: no answer at all', () => {
    expect(last({ sees_logs: false })).toBeNull();
    expect(last({ status: 'invited' })).toBeNull();
    expect(last({ status: 'withdrawn' })).toBeNull();
  });
});

describe('sparkTotals', () => {
  const day = (over: Partial<SparkDay>): SparkDay => ({
    day: TODAY,
    due: 2,
    done: 1,
    rest: false,
    mood: null,
    moodSum: 0,
    moodCount: 0,
    ...over,
  });

  it('adds done and due, leaving rest days out', () => {
    expect(sparkTotals([day({}), day({ done: 2 }), day({ rest: true, due: 2, done: 0 })])).toEqual({
      done: 3,
      due: 4,
      mood: null,
    });
  });

  it('averages feelings, not days', () => {
    expect(
      sparkTotals([day({ mood: 2, moodSum: 4, moodCount: 2 }), day({ mood: 5, moodSum: 5, moodCount: 1 })])
        .mood,
    ).toBe(3);
  });

  it('nothing at all: zeros and no mood', () => {
    expect(sparkTotals([])).toEqual({ done: 0, due: 0, mood: null });
  });
});

// Properties over generated rosters.

const arbDay = (i: number) =>
  fc
    .record({
      due: fc.integer({ min: 0, max: 6 }),
      done: fc.integer({ min: 0, max: 8 }),
      rest: fc.boolean(),
      mood_count: fc.integer({ min: 0, max: 4 }),
    })
    .chain((d) =>
      fc.integer({ min: d.mood_count, max: d.mood_count * 5 }).map((mood_sum) => ({
        ...d,
        mood_sum,
        day: addDays(TODAY, i - 27),
      })),
    );

const arbRow: fc.Arbitrary<RosterRow> = fc
  .record({
    client_id: fc.uuid(),
    full_name: fc.option(fc.constantFrom('Ana', 'Bea', 'Sam', 'Ñuria', 'Zoe'), { nil: null }),
    status: fc.constantFrom<LinkStatus>('invited', 'active', 'paused', 'ended', 'withdrawn'),
    seen: fc.boolean(),
    voice: fc.integer({ min: 0, max: 3 }),
    startOffset: fc.integer({ min: -120, max: 30 }),
    length: fc.integer({ min: 1, max: 120 }),
    lastOffset: fc.option(fc.integer({ min: -40, max: 2 }), { nil: null }),
    days: fc.tuple(...Array.from({ length: 28 }, (_, i) => arbDay(i))),
  })
  .map((r) => {
    const starts = addDays(TODAY, r.startOffset);
    return row({
      client_id: r.client_id,
      full_name: r.full_name,
      status: r.status,
      health_consent: r.seen,
      sees_logs: r.seen,
      unheard_voice_notes: r.voice,
      programme_starts_on: starts,
      programme_ends_on: addDays(starts, r.length - 1),
      last_active_at: r.lastOffset === null ? null : `${addDays(TODAY, r.lastOffset)}T10:00:00Z`,
      days: r.seen ? r.days : [],
    });
  });

describe('roster properties', () => {
  it('every client but a withdrawn invite appears once, past or current by status', () => {
    fc.assert(
      fc.property(fc.uniqueArray(arbRow, { selector: (r) => r.client_id, maxLength: 12 }), (rows) => {
        const { current, past } = buildRoster(rows, NOW);
        const want = rows.filter((r) => r.status !== 'withdrawn').map((r) => r.client_id);
        expect([...current, ...past].map((e) => e.id).sort()).toEqual([...want].sort());
        expect(current.every((e) => e.summary.status !== 'ended')).toBe(true);
        expect(past.every((e) => e.summary.status === 'ended')).toBe(true);
      }),
    );
  });

  it('the order does not depend on the order rows arrive in', () => {
    fc.assert(
      fc.property(
        fc
          .uniqueArray(arbRow, { selector: (r) => r.client_id, maxLength: 10 })
          .chain((rows) =>
            fc.tuple(fc.constant(rows), fc.shuffledSubarray(rows, { minLength: rows.length })),
          ),
        ([rows, shuffled]) => {
          const ids = (r: readonly RosterRow[]) => {
            const b = buildRoster(r, NOW);
            return [...b.current, ...b.past].map((e) => e.id);
          };
          expect(ids(shuffled)).toEqual(ids(rows));
        },
      ),
    );
  });

  it('sparks cover at most 14 days, done never exceeds due, feelings stay within 1–5', () => {
    fc.assert(
      fc.property(arbRow, (r) => {
        const [entry] = [...buildRoster([r], NOW).current, ...buildRoster([r], NOW).past];
        if (entry === undefined) return;
        expect(entry.spark.length).toBeLessThanOrEqual(SPARK_DAYS);
        for (const d of entry.spark) {
          expect(d.done).toBeLessThanOrEqual(d.due);
          if (d.mood !== null) {
            expect(d.mood).toBeGreaterThanOrEqual(1);
            expect(d.mood).toBeLessThanOrEqual(5);
          }
        }
        const totals = sparkTotals(entry.spark);
        expect(totals.done).toBeLessThanOrEqual(totals.due);
        if (totals.mood !== null) {
          expect(totals.mood).toBeGreaterThanOrEqual(1);
          expect(totals.mood).toBeLessThanOrEqual(5);
        }
      }),
    );
  });

  it('a running programme’s day is between 1 and its length; last activity is never negative', () => {
    fc.assert(
      fc.property(arbRow, (r) => {
        const s = summaryFromRow(r);
        const p = programmeState(s);
        if (p?.phase === 'running') {
          expect(p.day).toBeGreaterThanOrEqual(1);
          expect(p.day).toBeLessThanOrEqual(p.length);
        }
        if (p?.phase === 'upcoming') expect(p.startsIn).toBeGreaterThan(0);
        const a = lastActive(s);
        if (a?.kind === 'days') expect(a.days).toBeGreaterThanOrEqual(0);
      }),
    );
  });
});

describe('app members (DECISIONS 2026-12-24)', () => {
  it('lists members apart from the clients being coached, a voice note first, then by name', () => {
    const roster = buildRoster(
      [
        row({ client_id: 'a', full_name: 'Ana' }),
        row({ client_id: 'm1', full_name: 'Zoe', member_since: '2026-12-01' }),
        row({ client_id: 'm2', full_name: 'Bea', member_since: '2026-12-10', status: 'paused' }),
        row({ client_id: 'm3', full_name: 'Yan', member_since: '2026-12-10', unheard_voice_notes: 1 }),
        row({ client_id: 'e', full_name: 'Eve', member_since: '2026-10-01', status: 'ended' }),
      ],
      NOW,
    );
    expect(roster.current.map((e) => e.id)).toEqual(['a']);
    expect(roster.members.map((e) => e.id)).toEqual(['m3', 'm2', 'm1']);
    expect(roster.past.map((e) => e.id)).toEqual(['e']);
  });

  it('puts every row in exactly one list, withdrawn invites in none (property)', () => {
    const statuses: LinkStatus[] = ['invited', 'active', 'paused', 'ended', 'withdrawn'];
    fc.assert(
      fc.property(
        fc.array(fc.record({ status: fc.constantFrom(...statuses), member: fc.boolean() }), {
          maxLength: 12,
        }),
        (picks) => {
          const rows = picks.map((p, i) =>
            row({
              client_id: `c${String(i)}`,
              status: p.status,
              member_since:
                p.member && p.status !== 'invited' && p.status !== 'withdrawn' ? '2026-12-01' : null,
            }),
          );
          const r = buildRoster(rows, NOW);
          const ids = [...r.current, ...r.members, ...r.past].map((e) => e.id).sort();
          expect(ids).toEqual(
            rows
              .filter((x) => x.status !== 'withdrawn')
              .map((x) => x.client_id)
              .sort(),
          );
          for (const e of r.members)
            expect(e.summary.status === 'active' || e.summary.status === 'paused').toBe(true);
        },
      ),
    );
  });
});
