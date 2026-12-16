import { describe, expect, it } from 'vitest';
import { addDays, asLocalDate } from '@/shared/time';
import { SPARK_DAYS, buildRoster, sparkTotals, type RosterRow, type SparkDay } from './roster';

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

  it('gives the programme day, idle days and the last 14 days', () => {
    const [entry] = buildRoster([row({ last_active_at: '2026-12-13T08:00:00Z' })], NOW).current;
    expect(entry?.programme).toEqual({ day: 45, length: 90 });
    expect(entry?.idleDays).toBe(3);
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
          days: [],
        }),
      ],
      NOW,
    ).current;
    expect(entry?.programme).toBeNull();
    expect(entry?.idleDays).toBeNull();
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
