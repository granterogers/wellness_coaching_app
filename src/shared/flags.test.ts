import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { addDays, asLocalDate, type LocalDate } from './time';
import {
  FLAG_ORDER,
  attentionFlags,
  compareByFlags,
  daysInactive,
  moodAverage,
  programmeDay,
  summaryFromRow,
  weekSoFar,
  type ClientSummary,
  type FlagKind,
  type SummaryDay,
} from './flags';

// Wednesday 16 December 2026, midday in London.
const TODAY = asLocalDate('2026-12-16');
const NOW = new Date('2026-12-16T12:00:00Z');

function days(fill: (day: LocalDate, index: number) => Partial<SummaryDay> = () => ({})): SummaryDay[] {
  return Array.from({ length: 28 }, (_, i) => {
    const day = addDays(TODAY, i - 27);
    return { day, due: 2, done: 2, rest: false, moodSum: 0, moodCount: 0, ...fill(day, i) };
  });
}

function summary(over: Partial<ClientSummary> = {}): ClientSummary {
  return {
    status: 'active',
    invitedAt: '2026-11-01T09:00:00Z',
    today: TODAY,
    timeZone: 'Europe/London',
    programmeId: 'p1',
    programmeStartsOn: asLocalDate('2026-11-02'),
    programmeEndsOn: asLocalDate('2027-01-31'),
    startedOn: asLocalDate('2026-11-02'),
    healthConsent: true,
    seesLogs: true,
    lastActiveAt: '2026-12-16T08:00:00Z',
    days: days(),
    unheardVoiceNotes: 0,
    healthUpdated: false,
    ...over,
  };
}

const flags = (over: Partial<ClientSummary> = {}, now = NOW) => attentionFlags(summary(over), now);

describe('attention flags', () => {
  it('a client doing well has none', () => {
    expect(flags()).toEqual([]);
  });

  describe('consent withdrawn', () => {
    it('flags a coached client without health consent, and hides the data flags', () => {
      expect(
        flags({ healthConsent: false, seesLogs: false, lastActiveAt: null, healthUpdated: true }),
      ).toEqual(['consent']);
      expect(flags({ status: 'paused', healthConsent: false, seesLogs: false })).toEqual(['consent']);
    });
    it('is not shown once the coaching has ended', () => {
      expect(flags({ status: 'ended', healthConsent: false, seesLogs: false })).toEqual([]);
    });
    it('is not shown before coaching starts', () => {
      expect(flags({ status: 'invited', healthConsent: false, seesLogs: false })).not.toContain('consent');
    });
  });

  it('flags an unheard voice note, in any status', () => {
    expect(flags({ unheardVoiceNotes: 1 })).toEqual(['voice']);
    expect(flags({ status: 'ended', unheardVoiceNotes: 2 })).toContain('voice');
  });

  describe('no activity', () => {
    it('flags 2 or more local days without activity', () => {
      expect(flags({ lastActiveAt: '2026-12-14T20:00:00Z' })).toEqual(['inactive']);
      expect(flags({ lastActiveAt: '2026-12-15T23:30:00Z' })).toEqual([]);
    });
    it('reads the day in the client’s zone', () => {
      // 23:30 UTC on the 14th is already the 15th in Madrid: one day, not two.
      expect(flags({ lastActiveAt: '2026-12-14T23:30:00Z', timeZone: 'Europe/Madrid' })).toEqual([]);
      expect(flags({ lastActiveAt: '2026-12-14T23:30:00Z' })).toEqual(['inactive']);
    });
    it('counts from the start of coaching when the client has done nothing yet', () => {
      expect(flags({ lastActiveAt: null, startedOn: asLocalDate('2026-12-15') })).toEqual([]);
      expect(flags({ lastActiveAt: null, startedOn: asLocalDate('2026-12-14') })).toEqual(['inactive']);
    });
    it('needs an active link and a live programme', () => {
      const idle = { lastActiveAt: '2026-12-01T08:00:00Z' };
      expect(flags({ ...idle, status: 'paused' })).toEqual([]);
      expect(flags({ ...idle, status: 'ended' })).toEqual([]);
      expect(flags({ ...idle, programmeId: null })).toEqual([]);
    });
    it('needs the programme to be running today (started, and not past its end)', () => {
      const idle = { lastActiveAt: '2026-12-01T08:00:00Z' };
      expect(flags({ ...idle, programmeEndsOn: asLocalDate('2026-12-15') })).toEqual([]);
      expect(flags({ ...idle, programmeStartsOn: asLocalDate('2026-12-17') })).toEqual([]);
      expect(flags({ ...idle, programmeEndsOn: TODAY })).toEqual(['inactive']);
      expect(flags({ ...idle, programmeStartsOn: TODAY, startedOn: asLocalDate('2026-11-02') })).toEqual([
        'inactive',
      ]);
    });
  });

  describe('mood drop', () => {
    // Steady (3) for the month; the last week as given.
    const moods = (week: number[]) =>
      days((_day, i) =>
        i >= 21
          ? week[i - 21] === undefined
            ? {}
            : { moodSum: week[i - 21] ?? 0, moodCount: 1 }
          : { moodSum: 3, moodCount: 1 },
      );
    it('flags a 7-day average more than 1.0 below the 28-day one', () => {
      expect(flags({ days: moods([1, 1, 1]) })).toEqual(['mood']);
    });
    it('needs at least 3 feelings in the week', () => {
      expect(flags({ days: moods([1, 1]) })).toEqual([]);
    });
    it('does not flag a drop of exactly 1.0 or less', () => {
      // Month: 21 × 3 + 7 × 2 = 77 over 28 = 2.75; week 2: a drop of 0.75.
      expect(flags({ days: moods([2, 2, 2, 2, 2, 2, 2]) })).toEqual([]);
    });
    it('does not flag a drop of exactly 1.0', () => {
      // Before the week: four feelings of 4. The week: four of 2. Month 24 / 8 = 3, week 2.
      const exact = days((_day, i) =>
        i === 0 ? { moodSum: 16, moodCount: 4 } : i === 27 ? { moodSum: 8, moodCount: 4 } : {},
      );
      expect(moodAverage(exact, addDays(TODAY, -27), TODAY).average).toBe(3);
      expect(moodAverage(exact, addDays(TODAY, -6), TODAY).average).toBe(2);
      expect(flags({ days: exact })).toEqual([]);
      const over = days((_day, i) =>
        i === 0 ? { moodSum: 17, moodCount: 4 } : i === 27 ? { moodSum: 8, moodCount: 4 } : {},
      );
      expect(flags({ days: over })).toEqual(['mood']);
    });
    it('averages feelings, not days', () => {
      expect(
        moodAverage([{ day: TODAY, due: 0, done: 0, rest: false, moodSum: 9, moodCount: 3 }], TODAY, TODAY),
      ).toEqual({
        average: 3,
        count: 3,
      });
      expect(moodAverage([], TODAY, TODAY)).toEqual({ average: null, count: 0 });
    });
  });

  describe('a low week', () => {
    // Monday 14 and Tuesday 15 December.
    const week = (done: number, extra: (day: LocalDate) => Partial<SummaryDay> = () => ({})) =>
      days((day) => (day >= asLocalDate('2026-12-14') ? { done, ...extra(day) } : {}));
    it('flags under half done from Wednesday, counting Monday to yesterday', () => {
      expect(flags({ days: week(0) })).toEqual(['week']);
      expect(weekSoFar(week(0), TODAY)).toEqual({ due: 4, done: 0 });
      expect(flags({ days: week(1) })).toEqual([]); // exactly half
    });
    it('waits for Wednesday', () => {
      const tuesday = asLocalDate('2026-12-15');
      const tue = days((day) => (day >= asLocalDate('2026-12-14') ? { done: 0 } : {})).slice(0, 27);
      expect(
        attentionFlags(summary({ today: tuesday, days: tue }), new Date('2026-12-15T12:00:00Z')),
      ).not.toContain('week');
    });
    it('leaves rest days out', () => {
      // Monday was a rest day; Tuesday's two were done: two of two.
      expect(
        flags({ days: week(0, (day) => (day === asLocalDate('2026-12-14') ? { rest: true } : { done: 2 })) }),
      ).toEqual([]);
      expect(
        weekSoFar(
          week(0, () => ({ rest: true })),
          TODAY,
        ),
      ).toEqual({ due: 0, done: 0 });
    });
    it('needs something due', () => {
      expect(flags({ days: week(0, () => ({ due: 0 })) })).toEqual([]);
    });
  });

  describe('invite not accepted', () => {
    it('flags an invite still open after 3 days', () => {
      const invited = {
        status: 'invited' as const,
        programmeId: null,
        startedOn: null,
        lastActiveAt: null,
        days: [],
      };
      expect(flags({ ...invited, invitedAt: '2026-12-13T12:00:00Z' })).toEqual(['invite']);
      expect(flags({ ...invited, invitedAt: '2026-12-13T12:00:01Z' })).toEqual([]);
    });
  });

  describe('health info updated', () => {
    it('flags an update the coach hasn’t opened, while they can read it', () => {
      expect(flags({ healthUpdated: true })).toEqual(['health']);
      expect(flags({ healthUpdated: true, status: 'ended' })).toEqual(['health']);
      expect(flags({ healthUpdated: true, seesLogs: false })).toEqual([]);
    });
  });

  it('lists several flags most urgent first', () => {
    expect(
      flags({ unheardVoiceNotes: 1, healthUpdated: true, lastActiveAt: '2026-12-10T08:00:00Z' }),
    ).toEqual(['voice', 'inactive', 'health']);
  });
});

const arbSummary: fc.Arbitrary<ClientSummary> = fc.record({
  status: fc.constantFrom('invited', 'active', 'paused', 'ended', 'withdrawn' as const),
  invitedAt: fc
    .date({ min: new Date('2026-11-01'), max: NOW, noInvalidDate: true })
    .map((d) => d.toISOString()),
  today: fc.constant(TODAY),
  timeZone: fc.constantFrom('Europe/London', 'Europe/Madrid', 'Asia/Kolkata', 'America/Los_Angeles'),
  programmeId: fc.option(fc.constant('p1'), { nil: null }),
  programmeStartsOn: fc.option(
    fc.integer({ min: -40, max: 5 }).map((n) => addDays(TODAY, n)),
    { nil: null },
  ),
  programmeEndsOn: fc.option(
    fc.integer({ min: -5, max: 90 }).map((n) => addDays(TODAY, n)),
    { nil: null },
  ),
  startedOn: fc.option(
    fc.integer({ min: 0, max: 40 }).map((n) => addDays(TODAY, -n)),
    { nil: null },
  ),
  healthConsent: fc.boolean(),
  seesLogs: fc.boolean(),
  lastActiveAt: fc.option(
    fc.date({ min: new Date('2026-11-01'), max: NOW, noInvalidDate: true }).map((d) => d.toISOString()),
    { nil: null },
  ),
  days: fc
    .array(
      fc.record({
        due: fc.integer({ min: 0, max: 4 }),
        done: fc.integer({ min: 0, max: 4 }),
        rest: fc.boolean(),
        moods: fc.array(fc.integer({ min: 1, max: 5 }), { maxLength: 3 }),
      }),
      { minLength: 28, maxLength: 28 },
    )
    .map((list) =>
      list.map((d, i) => ({
        day: addDays(TODAY, i - 27),
        due: d.due,
        done: d.done,
        rest: d.rest,
        moodSum: d.moods.reduce((a, b) => a + b, 0),
        moodCount: d.moods.length,
      })),
    ),
  unheardVoiceNotes: fc.integer({ min: 0, max: 3 }),
  healthUpdated: fc.boolean(),
});

describe('attention flags (properties)', () => {
  it('lists each flag once, in FLAG_ORDER', () => {
    fc.assert(
      fc.property(arbSummary, (s) => {
        const out = attentionFlags(s, NOW);
        expect(out).toEqual(FLAG_ORDER.filter((f) => out.includes(f)));
      }),
    );
  });

  it('never raises a data flag the coach can’t read', () => {
    fc.assert(
      fc.property(arbSummary, (s) => {
        const out = attentionFlags({ ...s, seesLogs: false }, NOW);
        for (const f of ['inactive', 'mood', 'week', 'health'] as FlagKind[]) expect(out).not.toContain(f);
      }),
    );
  });

  it('only an invited client can have the invite flag, and an invited client has no data flags', () => {
    fc.assert(
      fc.property(arbSummary, (s) => {
        const out = attentionFlags(s, NOW);
        if (s.status !== 'invited') expect(out).not.toContain('invite');
        else
          for (const f of ['consent', 'inactive', 'mood', 'week', 'health'] as FlagKind[])
            expect(out).not.toContain(f);
      }),
    );
  });

  it('a day of everything done never makes the week flag appear', () => {
    fc.assert(
      fc.property(arbSummary, fc.integer({ min: 0, max: 27 }), (s, index) => {
        const before = attentionFlags(s, NOW).includes('week');
        const days = s.days.map((d, i) => (i === index ? { ...d, done: d.due } : d));
        const after = attentionFlags({ ...s, days }, NOW).includes('week');
        expect(!before && after).toBe(false);
      }),
    );
  });

  it('activity today clears the inactive flag', () => {
    fc.assert(
      fc.property(arbSummary, (s) => {
        expect(attentionFlags({ ...s, lastActiveAt: NOW.toISOString() }, NOW)).not.toContain('inactive');
      }),
    );
  });
});

describe('roster order', () => {
  const row = (name: string, f: FlagKind[]) => ({ name, flags: f });
  it('puts the most urgent flag first, then more flags, then names; clients without flags last', () => {
    const rows = [
      row('Zoe', []),
      row('Ana', []),
      row('Bea', ['week']),
      row('Cal', ['voice']),
      row('Dee', ['voice', 'week']),
      row('Eve', ['consent']),
    ];
    expect(rows.sort(compareByFlags).map((r) => r.name)).toEqual(['Eve', 'Dee', 'Cal', 'Bea', 'Ana', 'Zoe']);
  });
  it('is a consistent order', () => {
    const arbRow = fc.record({
      name: fc.string({ maxLength: 4 }),
      flags: fc.subarray([...FLAG_ORDER]),
    });
    fc.assert(
      fc.property(arbRow, arbRow, (a, b) => {
        expect(Math.sign(compareByFlags(a, b))).toBe(-Math.sign(compareByFlags(b, a)) || 0);
      }),
    );
  });
});

describe('helpers', () => {
  it('daysInactive is null with neither activity nor a start', () => {
    expect(daysInactive(summary({ lastActiveAt: null, startedOn: null }))).toBeNull();
  });
  it('programmeDay reads "day of length", clamped to the programme', () => {
    const start = asLocalDate('2026-11-24');
    expect(programmeDay(TODAY, start, addDays(start, 89))).toEqual({ day: 23, length: 90 });
    expect(programmeDay(TODAY, addDays(TODAY, 3), addDays(TODAY, 30))).toEqual({ day: 0, length: 28 });
    expect(programmeDay(TODAY, asLocalDate('2026-12-01'), asLocalDate('2026-12-10'))).toEqual({
      day: 10,
      length: 10,
    });
    expect(programmeDay(TODAY, null, null)).toBeNull();
  });
});

describe('summaryFromRow', () => {
  it('maps a view row to the facts the flags read', () => {
    const row = {
      client_id: 'c1',
      full_name: 'Ana',
      timezone: 'Europe/London',
      status: 'active' as const,
      invited_at: '2026-11-01T09:00:00Z',
      started_on: '2026-11-02',
      today: '2026-12-16',
      programme_id: 'p1',
      programme_starts_on: '2026-11-02',
      programme_ends_on: '2027-01-31',
      health_consent: true,
      sees_logs: true,
      last_active_at: null,
      days: [{ day: '2026-12-16', due: 2, done: 1, rest: false, mood_sum: 4, mood_count: 1 }],
      unheard_voice_notes: 1,
      health_updated: false,
    };
    expect(summaryFromRow(row)).toEqual({
      status: 'active',
      invitedAt: '2026-11-01T09:00:00Z',
      today: TODAY,
      timeZone: 'Europe/London',
      programmeId: 'p1',
      programmeStartsOn: asLocalDate('2026-11-02'),
      programmeEndsOn: asLocalDate('2027-01-31'),
      startedOn: asLocalDate('2026-11-02'),
      healthConsent: true,
      seesLogs: true,
      lastActiveAt: null,
      days: [{ day: TODAY, due: 2, done: 1, rest: false, moodSum: 4, moodCount: 1 }],
      unheardVoiceNotes: 1,
      healthUpdated: false,
    });
    expect(summaryFromRow({ ...row, started_on: null }).startedOn).toBeNull();
    const none = summaryFromRow({
      ...row,
      programme_id: null,
      programme_starts_on: null,
      programme_ends_on: null,
    });
    expect([none.programmeStartsOn, none.programmeEndsOn]).toEqual([null, null]);
    expect(summaryFromRow({ ...row, health_updated: null }).healthUpdated).toBe(false);
  });
});

describe('app members (DECISIONS 2026-12-24)', () => {
  it('raises nothing for a member but a voice note waiting to be heard', () => {
    const quiet = days(() => ({ done: 0, moodSum: 1, moodCount: 1 }));
    expect(flags({ member: true, days: quiet, lastActiveAt: null, healthConsent: false })).toEqual([]);
    expect(flags({ member: true, status: 'paused', healthUpdated: true })).toEqual([]);
    expect(flags({ member: true, unheardVoiceNotes: 2 })).toEqual(['voice']);
  });

  it('flags an ended member’s link like any ended link', () => {
    expect(flags({ member: true, status: 'ended', unheardVoiceNotes: 1, healthUpdated: true })).toEqual([
      'voice',
      'health',
    ]);
  });

  it('reads membership from the view row only when it began', () => {
    const base = summaryFromRow({
      client_id: 'c',
      full_name: 'C',
      timezone: 'Europe/London',
      status: 'active',
      invited_at: '2026-11-01T09:00:00Z',
      started_on: '2026-11-02',
      today: '2026-12-16',
      programme_id: null,
      programme_starts_on: null,
      programme_ends_on: null,
      health_consent: true,
      sees_logs: true,
      last_active_at: null,
      days: [],
      unheard_voice_notes: 0,
      health_updated: false,
    });
    expect(base.member).toBeUndefined();
    expect(summaryFromRow({ ...rowOf(base), member_since: null }).member).toBeUndefined();
    expect(summaryFromRow({ ...rowOf(base), member_since: '2026-12-16' }).member).toBe(true);
  });

  it('never lets a member carry a flag other than a voice note, whatever the facts (property)', () => {
    fc.assert(
      fc.property(arbSummary, (s) => {
        const open = s.status === 'active' || s.status === 'paused';
        const got = attentionFlags({ ...s, member: true }, NOW);
        if (open) expect(got).toEqual(s.unheardVoiceNotes > 0 ? ['voice'] : []);
        else expect(got).toEqual(attentionFlags({ ...s, member: false }, NOW));
      }),
    );
  });
});

function rowOf(s: ClientSummary) {
  return {
    client_id: 'c',
    full_name: 'C',
    timezone: s.timeZone,
    status: s.status,
    invited_at: s.invitedAt,
    started_on: s.startedOn,
    today: s.today,
    programme_id: s.programmeId,
    programme_starts_on: s.programmeStartsOn,
    programme_ends_on: s.programmeEndsOn,
    health_consent: s.healthConsent,
    sees_logs: s.seesLogs,
    last_active_at: s.lastActiveAt,
    days: [],
    unheard_voice_notes: s.unheardVoiceNotes,
    health_updated: s.healthUpdated,
  };
}

describe('messages waiting (DECISIONS 2026-12-30)', () => {
  it('flags a client whose message the coach hasn’t read, after a voice note', () => {
    expect(flags({ unreadMessages: 1 })).toEqual(['message']);
    expect(flags({ unreadMessages: 2, unheardVoiceNotes: 1 })).toEqual(['voice', 'message']);
    expect(flags({ unreadMessages: 0 })).toEqual([]);
  });

  it('shows it whatever the consent: messages are correspondence, not health data', () => {
    expect(flags({ unreadMessages: 1, healthConsent: false, seesLogs: false })).toEqual([
      'consent',
      'message',
    ]);
    expect(flags({ status: 'paused', unreadMessages: 3 })).toContain('message');
    expect(flags({ status: 'invited', unreadMessages: 1 })).toContain('message');
  });

  it('never on an ended link: its thread is read-only, so the message can no longer be read', () => {
    expect(flags({ status: 'ended', unreadMessages: 2 })).not.toContain('message');
    expect(flags({ status: 'ended', member: true, unreadMessages: 1 })).not.toContain('message');
    expect(flags({ status: 'withdrawn', unreadMessages: 1 })).not.toContain('message');
  });

  it('asks for an app member too, with a voice note or alone', () => {
    expect(flags({ member: true, unreadMessages: 1 })).toEqual(['message']);
    expect(flags({ member: true, unreadMessages: 1, unheardVoiceNotes: 1 })).toEqual(['voice', 'message']);
    expect(flags({ member: true, status: 'paused', unreadMessages: 1, healthUpdated: true })).toEqual([
      'message',
    ]);
  });

  it('reads the count from the view row only when some wait', () => {
    const row = {
      client_id: 'c',
      full_name: 'C',
      timezone: 'Europe/London',
      status: 'active' as const,
      invited_at: '2026-11-01T09:00:00Z',
      started_on: '2026-11-02',
      today: '2026-12-16',
      programme_id: null,
      programme_starts_on: null,
      programme_ends_on: null,
      health_consent: true,
      sees_logs: true,
      last_active_at: null,
      days: [],
      unheard_voice_notes: 0,
      health_updated: false,
    };
    expect(summaryFromRow(row).unreadMessages).toBeUndefined();
    expect(summaryFromRow({ ...row, unread_messages: 0 }).unreadMessages).toBeUndefined();
    expect(summaryFromRow({ ...row, unread_messages: 2 }).unreadMessages).toBe(2);
  });

  it('a member never carries a flag beyond a voice note or a message (property)', () => {
    fc.assert(
      fc.property(arbSummary, fc.nat({ max: 5 }), (s, unread) => {
        const open = s.status === 'active' || s.status === 'paused';
        const got = attentionFlags({ ...s, member: true, unreadMessages: unread }, NOW);
        if (open) {
          expect(got).toEqual(
            FLAG_ORDER.filter(
              (f) => (f === 'voice' && s.unheardVoiceNotes > 0) || (f === 'message' && unread > 0),
            ),
          );
        }
        expect(got.includes('message')).toBe(unread > 0 && (open || s.status === 'invited'));
      }),
    );
  });
});
