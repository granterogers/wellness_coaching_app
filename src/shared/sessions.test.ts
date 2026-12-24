import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  awaitsCompletion,
  checkDraft,
  countdown,
  editable,
  instantIn,
  isWallTime,
  nextSessions,
  originalSessionId,
  pastSessions,
  sessionIcs,
  sessionUid,
  upcomingSessions,
  wallClockIn,
  zoneOffsetMs,
  type Session,
  type WallTime,
} from './sessions';
import { asLocalDate } from './time';
import { daysBetween, localDateIn } from './time';

const ZONES = [
  'UTC',
  'Europe/London',
  'Europe/Madrid',
  'America/New_York',
  'America/St_Johns',
  'Asia/Kolkata',
  'Asia/Kathmandu',
  'Atlantic/Cape_Verde',
  'Australia/Lord_Howe',
  'Pacific/Chatham',
  'Pacific/Kiritimati',
];
const arbZone = fc.constantFrom(...ZONES);
const arbInstant = fc
  .integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2100, 0, 1) })
  .map((ms) => new Date(Math.floor(ms / 60_000) * 60_000));

const t = (s: string) => s as WallTime;
const d = asLocalDate;

describe('wall-clock times', () => {
  it('accepts HH:MM on a 24-hour clock only', () => {
    expect(isWallTime('00:00')).toBe(true);
    expect(isWallTime('23:59')).toBe(true);
    expect(isWallTime('24:00')).toBe(false);
    expect(isWallTime('9:30')).toBe(false);
    expect(isWallTime('12:60')).toBe(false);
  });

  it('reads the date and time of an instant in a zone, and its offset', () => {
    const at = new Date('2026-07-01T23:30:00Z');
    expect(wallClockIn(at, 'Europe/London')).toEqual({ date: '2026-07-02', time: '00:30' });
    expect(wallClockIn(at, 'Asia/Kolkata')).toEqual({ date: '2026-07-02', time: '05:00' });
    expect(wallClockIn(at, 'America/St_Johns')).toEqual({ date: '2026-07-01', time: '21:00' });
    expect(zoneOffsetMs(at, 'Asia/Kathmandu')).toBe((5 * 60 + 45) * 60_000);
    expect(zoneOffsetMs(at, 'Atlantic/Cape_Verde')).toBe(-60 * 60_000);
  });
});

describe('instantIn', () => {
  it('turns a wall-clock time in a zone into the instant', () => {
    expect(instantIn(d('2026-07-02'), t('10:00'), 'Europe/London').toISOString()).toBe(
      '2026-07-02T09:00:00.000Z',
    );
    expect(instantIn(d('2026-01-15'), t('10:00'), 'Europe/London').toISOString()).toBe(
      '2026-01-15T10:00:00.000Z',
    );
    expect(instantIn(d('2026-01-15'), t('10:00'), 'Asia/Kolkata').toISOString()).toBe(
      '2026-01-15T04:30:00.000Z',
    );
    expect(instantIn(d('2026-01-15'), t('00:15'), 'Pacific/Kiritimati').toISOString()).toBe(
      '2026-01-14T10:15:00.000Z',
    );
  });

  it('moves a time the clocks skip forward by the gap, and takes the first of a time they show twice', () => {
    // UK: 01:00 → 02:00 on 29 March 2026; 02:00 → 01:00 on 25 October 2026.
    expect(instantIn(d('2026-03-29'), t('01:30'), 'Europe/London').toISOString()).toBe(
      '2026-03-29T01:30:00.000Z',
    );
    expect(instantIn(d('2026-10-25'), t('01:30'), 'Europe/London').toISOString()).toBe(
      '2026-10-25T00:30:00.000Z',
    );
    // Lord Howe changes by half an hour.
    expect(instantIn(d('2026-10-04'), t('02:15'), 'Australia/Lord_Howe').toISOString()).toBe(
      '2026-10-03T15:45:00.000Z',
    );
  });

  it('round-trips: the wall clock of any instant leads back to it, or to the first instant showing it', () => {
    fc.assert(
      fc.property(arbInstant, arbZone, (at, zone) => {
        const { date, time } = wallClockIn(at, zone);
        const back = instantIn(date, time, zone);
        expect(wallClockIn(back, zone)).toEqual({ date, time });
        expect(back.getTime()).toBeLessThanOrEqual(at.getTime());
        // Only a repeated hour gives an earlier instant, and never more than the change (≤ 2 h).
        expect(at.getTime() - back.getTime()).toBeLessThanOrEqual(2 * 3_600_000);
      }),
    );
  });

  it('is monotonic over times the clocks show: a later one on the same day is never an earlier instant', () => {
    fc.assert(
      fc.property(
        arbInstant,
        arbZone,
        fc.integer({ min: 0, max: 1439 }),
        fc.integer({ min: 0, max: 1439 }),
        (at, zone, a, b) => {
          const { date } = wallClockIn(at, zone);
          const hm = (m: number) =>
            t(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          // A skipped time moves past the gap, so it can land after a later time that exists.
          fc.pre(wallClockIn(instantIn(date, hm(lo), zone), zone).time === hm(lo));
          expect(instantIn(date, hm(lo), zone).getTime()).toBeLessThanOrEqual(
            instantIn(date, hm(hi), zone).getTime(),
          );
        },
      ),
    );
  });
});

describe('instantIn around the gap', () => {
  it('a skipped time can land after a later time that exists', () => {
    // 01:30 on the UK's spring morning is 02:30 BST (01:30Z); 02:00 is 02:00 BST (01:00Z).
    expect(instantIn(d('2026-03-29'), t('01:30'), 'Europe/London').toISOString()).toBe(
      '2026-03-29T01:30:00.000Z',
    );
    expect(instantIn(d('2026-03-29'), t('02:00'), 'Europe/London').toISOString()).toBe(
      '2026-03-29T01:00:00.000Z',
    );
  });
});

const NOW = new Date('2026-12-21T12:00:00Z');
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();
const session = (
  id: string,
  startH: number,
  status: Session['status'] = 'scheduled',
  source: Session['source'] = 'manual',
): Session => ({
  id,
  startsAt: at(startH),
  endsAt: at(startH + 1),
  status,
  source,
  meetingUrl: null,
});

describe('upcoming and past sessions', () => {
  const all = [
    session('later', 48),
    session('soon', 2),
    session('now', -0.5),
    session('done', -24, 'completed'),
    session('missed', -48),
    session('off', 5, 'cancelled'),
    session('moved', 3, 'superseded'),
  ];

  it('coming up: scheduled or cancelled and not over (one under way included), soonest first', () => {
    expect(upcomingSessions(all, NOW).map((s) => s.id)).toEqual(['now', 'soon', 'off', 'later']);
  });

  it('past: the rest, latest first, without superseded bookings', () => {
    expect(pastSessions(all, NOW).map((s) => s.id)).toEqual(['done', 'missed']);
  });

  it('a cancelled session moves to past once its time is over', () => {
    expect(pastSessions([session('off', -5, 'cancelled')], NOW).map((s) => s.id)).toEqual(['off']);
  });

  it('every session but a superseded one is in exactly one list', () => {
    const arbSession = fc.record({
      id: fc.uuid(),
      startH: fc.integer({ min: -2000, max: 2000 }),
      status: fc.constantFrom<Session['status']>('scheduled', 'cancelled', 'completed', 'superseded'),
    });
    fc.assert(
      fc.property(fc.array(arbSession, { maxLength: 20 }), (raw) => {
        const list = raw.map((r) => session(r.id, r.startH, r.status));
        const up = upcomingSessions(list, NOW).map((s) => s.id);
        const past = pastSessions(list, NOW).map((s) => s.id);
        expect(up.filter((id) => past.includes(id))).toEqual([]);
        expect([...up, ...past].sort()).toEqual(
          list
            .filter((s) => s.status !== 'superseded')
            .map((s) => s.id)
            .sort(),
        );
      }),
    );
  });

  it('a session that has started and is still scheduled awaits completion; only manual scheduled ones are editable', () => {
    expect(awaitsCompletion(session('a', -1), NOW)).toBe(true);
    expect(awaitsCompletion(session('b', 1), NOW)).toBe(false);
    expect(awaitsCompletion(session('c', -1, 'cancelled'), NOW)).toBe(false);
    expect(editable(session('d', 1))).toBe(true);
    expect(editable(session('e', 1, 'scheduled', 'calendly'))).toBe(false);
    expect(editable(session('f', 1, 'completed'))).toBe(false);
  });
});

describe('checkDraft', () => {
  const ok = { date: '2026-12-22', time: '10:00', minutes: 50, url: '' };

  it('moving a session: a start left as it was is kept exactly, even in an hour the clocks repeat', () => {
    // 01:30Z on 25 October is the second 02:30 in Madrid, which reads back as the first (00:30Z).
    const stored = '2026-10-25T01:30:00.000Z';
    const same = { date: '2026-10-25', time: '02:30', minutes: 60, url: '' };
    expect(checkDraft(same, 'Europe/Madrid')).toMatchObject({ startsAt: '2026-10-25T00:30:00.000Z' });
    expect(checkDraft(same, 'Europe/Madrid', stored)).toMatchObject({
      ok: true,
      startsAt: stored,
      endsAt: '2026-10-25T02:30:00.000Z',
    });
    // Changed, it is read afresh.
    expect(checkDraft({ ...same, time: '03:00' }, 'Europe/Madrid', stored)).toMatchObject({
      startsAt: '2026-10-25T02:00:00.000Z',
    });
    expect(checkDraft({ ...same, date: '2026-10-26' }, 'Europe/Madrid', stored)).toMatchObject({
      startsAt: '2026-10-26T01:30:00.000Z',
    });
  });

  it('gives the times in the zone and the link', () => {
    expect(checkDraft({ ...ok, url: ' https://meet.example.test/a ' }, 'Europe/Madrid')).toEqual({
      ok: true,
      startsAt: '2026-12-22T09:00:00.000Z',
      endsAt: '2026-12-22T09:50:00.000Z',
      meetingUrl: 'https://meet.example.test/a',
    });
    expect(checkDraft(ok, 'UTC')).toMatchObject({ ok: true, meetingUrl: null });
  });

  it('names everything wrong with a draft', () => {
    expect(
      checkDraft({ date: '2026-02-30', time: '25:00', minutes: 4, url: 'http://x.test' }, 'UTC'),
    ).toEqual({
      ok: false,
      problems: ['date', 'time', 'minutes', 'url'],
    });
    expect(checkDraft({ ...ok, minutes: 481 }, 'UTC')).toEqual({ ok: false, problems: ['minutes'] });
    expect(checkDraft({ ...ok, minutes: 50.5 }, 'UTC')).toEqual({ ok: false, problems: ['minutes'] });
    expect(checkDraft({ ...ok, url: 'https://a b' }, 'UTC')).toEqual({ ok: false, problems: ['url'] });
    expect(checkDraft({ ...ok, url: `https://${'a'.repeat(1993)}` }, 'UTC')).toEqual({
      ok: false,
      problems: ['url'],
    });
    expect(checkDraft({ ...ok, minutes: 480 }, 'UTC')).toMatchObject({ ok: true });
  });

  it("a session it accepts always ends after it starts, within the database's eight hours", () => {
    fc.assert(
      fc.property(arbInstant, arbZone, fc.integer({ min: 5, max: 480 }), (when, zone, minutes) => {
        const { date, time } = wallClockIn(when, zone);
        const r = checkDraft({ date, time, minutes, url: '' }, zone);
        if (!r.ok) throw new Error('refused');
        const len = Date.parse(r.endsAt) - Date.parse(r.startsAt);
        expect(len).toBe(minutes * 60_000);
        expect(len).toBeLessThanOrEqual(8 * 3_600_000);
      }),
    );
  });
});

describe('nextSessions', () => {
  it('the soonest session not yet over for each client (one under way counts)', () => {
    const row = (clientId: string, startH: number) => ({
      clientId,
      startsAt: at(startH),
      endsAt: at(startH + 1),
    });
    const next = nextSessions([row('a', 30), row('a', 5), row('b', -0.5), row('c', -3)], NOW);
    expect([...next.entries()].sort()).toEqual([
      ['a', at(5)],
      ['b', at(-0.5)],
    ]);
    // One that ends right now is over.
    expect(nextSessions([row('d', -1)], NOW).size).toBe(0);
  });

  it('is the earliest start among those not over, per client, whatever the order', () => {
    const arbRow = fc.record({
      clientId: fc.constantFrom('a', 'b', 'c'),
      startH: fc.integer({ min: -100, max: 100 }),
      lengthH: fc.integer({ min: 1, max: 8 }),
    });
    fc.assert(
      fc.property(fc.array(arbRow, { maxLength: 15 }), (raw) => {
        const rows = raw.map((r) => ({
          clientId: r.clientId,
          startsAt: at(r.startH),
          endsAt: at(r.startH + r.lengthH),
        }));
        const next = nextSessions(rows, NOW);
        expect(nextSessions([...rows].reverse(), NOW)).toEqual(next);
        for (const client of ['a', 'b', 'c']) {
          const open = rows.filter((r) => r.clientId === client && Date.parse(r.endsAt) > NOW.getTime());
          const soonest = open.map((r) => r.startsAt).sort()[0];
          expect(next.get(client)).toBe(soonest);
        }
      }),
    );
  });
});

describe('countdown', () => {
  const tz = 'Europe/London';
  const now = new Date('2026-12-16T21:30:00Z');
  const c = (start: string, minutes = 50) =>
    countdown(start, new Date(Date.parse(start) + minutes * 60_000).toISOString(), now, tz);

  it('minutes in the last hour, hours until 12 hours away, then calendar days', () => {
    expect(c('2026-12-17T09:30:00Z')).toEqual({ kind: 'days', n: 1 });
    expect(c('2026-12-19T09:00:00Z')).toEqual({ kind: 'days', n: 3 });
    // Tomorrow, but close: hours, never "tomorrow" for a session a few hours away.
    expect(c('2026-12-17T09:29:00Z')).toEqual({ kind: 'hours', n: 11 });
    expect(c('2026-12-17T00:30:00Z')).toEqual({ kind: 'hours', n: 3 });
    expect(c('2026-12-16T23:45:00Z')).toEqual({ kind: 'hours', n: 2 });
    expect(c('2026-12-16T22:30:00Z')).toEqual({ kind: 'hours', n: 1 });
    expect(c('2026-12-16T22:29:00Z')).toEqual({ kind: 'minutes', n: 59 });
    expect(c('2026-12-16T21:30:30Z')).toEqual({ kind: 'minutes', n: 1 });
  });

  it('a session just after midnight, minutes away, counts minutes', () => {
    // 23:45 in Los Angeles; the session is at 00:00 there (08:00 London).
    const late = new Date('2026-12-17T07:45:00Z');
    expect(countdown('2026-12-17T08:00:00Z', '2026-12-17T08:50:00Z', late, 'America/Los_Angeles')).toEqual({
      kind: 'minutes',
      n: 15,
    });
  });

  it('counts real hours across a clock change', () => {
    // UK clocks go forward at 01:00 UTC on 28 March 2027: 00:30 GMT to 10:00 BST is 8.5 real hours.
    expect(
      countdown('2027-03-28T09:00:00Z', '2027-03-28T09:50:00Z', new Date('2027-03-28T00:30:00Z'), tz),
    ).toEqual({ kind: 'hours', n: 8 });
    // A day across the change is still one calendar day.
    expect(
      countdown('2027-03-28T20:00:00Z', '2027-03-28T20:50:00Z', new Date('2027-03-27T20:00:00Z'), tz),
    ).toEqual({ kind: 'days', n: 1 });
  });

  it('in any zone: minutes and hours are real time, days are calendar days from 12 hours', () => {
    const zones = [
      'Europe/London',
      'America/New_York',
      'America/Los_Angeles',
      'Australia/Sydney',
      'Asia/Kolkata',
    ];
    // Across both 2027 clock changes in the north and the south.
    const from = Date.parse('2027-03-01T00:00:00Z');
    fc.assert(
      fc.property(
        fc.constantFrom(...zones),
        fc.integer({ min: 0, max: 240 * 24 * 60 }),
        fc.integer({ min: 1, max: 60 * 24 * 10 }),
        (zone, offset, ahead) => {
          const at = new Date(from + offset * 60_000);
          const start = new Date(at.getTime() + ahead * 60_000);
          const r = countdown(
            start.toISOString(),
            new Date(start.getTime() + 3_000_000).toISOString(),
            at,
            zone,
          );
          const days = daysBetween(localDateIn(at, zone), localDateIn(start, zone));
          if (ahead < 60) expect(r).toEqual({ kind: 'minutes', n: ahead });
          else if (ahead >= 720 && days >= 1) expect(r).toEqual({ kind: 'days', n: days });
          else expect(r).toEqual({ kind: 'hours', n: Math.floor(ahead / 60) });
        },
      ),
    );
  });

  it('under way from its start until its end, then over', () => {
    expect(c('2026-12-16T21:30:00Z')).toEqual({ kind: 'underWay' });
    expect(c('2026-12-16T20:45:00Z', 45)).toEqual({ kind: 'over' });
  });

  it('days follow the client’s zone, not UTC', () => {
    // 21:30 UTC is already the 17th in Tokyo: a session at 02:00 UTC on the 17th is today there.
    expect(countdown('2026-12-17T02:00:00Z', '2026-12-17T02:50:00Z', now, 'Asia/Tokyo')).toEqual({
      kind: 'hours',
      n: 4,
    });
  });

  it('never counts up: a session later never shows a smaller countdown of the same kind', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 60 * 24 * 30 }), fc.integer({ min: 1, max: 60 }), (m, extra) => {
        const at = (mins: number) => new Date(now.getTime() + mins * 60_000).toISOString();
        const a = countdown(at(m), at(m + 50), now, tz);
        const b = countdown(at(m + extra), at(m + extra + 50), now, tz);
        const rank = { underWay: 0, over: -1, minutes: 1, hours: 2, days: 3 } as const;
        expect(rank[b.kind]).toBeGreaterThanOrEqual(rank[a.kind]);
        if (a.kind === b.kind && 'n' in a && 'n' in b) expect(b.n).toBeGreaterThanOrEqual(a.n);
      }),
    );
  });
});

describe('sessionIcs', () => {
  const s = {
    id: 's1',
    startsAt: '2026-12-18T10:00:00.000Z',
    endsAt: '2026-12-18T10:50:00.000Z',
    meetingUrl: 'https://meet.example.test/ana',
  };

  it('one event in UTC with a stable id, the title escaped and the link', () => {
    const ics = sessionIcs(s, 'Coaching session; with Grant, online', new Date('2026-12-16T12:00:00Z'));
    const lines = ics.split('\r\n');
    expect(lines).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//GR Wellness//Sessions//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:s1@grantrogerswellness.com',
      'DTSTAMP:20261216T120000Z',
      'DTSTART:20261218T100000Z',
      'DTEND:20261218T105000Z',
      'SUMMARY:Coaching session\\; with Grant\\, online',
      'URL:https://meet.example.test/ana',
      'LOCATION:https://meet.example.test/ana',
      'STATUS:CONFIRMED',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ]);
    expect(sessionIcs({ ...s, meetingUrl: null }, 'Sesión', new Date())).not.toContain('URL:');
  });

  it('folds long lines at 75 octets without splitting a character', () => {
    const tricky = fc.constantFrom('\\', ';', ',', '\n', '\r\n', 'é', '👩‍👩‍👧', 'n', 'N', ' ');
    const title = fc
      .array(fc.oneof(fc.string({ unit: 'grapheme', minLength: 1, maxLength: 4 }), tricky), {
        minLength: 1,
        maxLength: 120,
      })
      .map((parts) => parts.join(''));
    fc.assert(
      fc.property(title, (title) => {
        const ics = sessionIcs(s, title, new Date('2026-12-16T12:00:00Z'));
        const encoder = new TextEncoder();
        for (const line of ics.split('\r\n')) expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
        // Unfolded and unescaped in one pass, the title comes back whole (line breaks as \n).
        const summary = ics
          .replace(/\r\n /g, '')
          .split('\r\n')
          .find((l) => l.startsWith('SUMMARY:'));
        expect(
          summary
            ?.slice('SUMMARY:'.length)
            .replace(/\\([\\;,nN])/g, (_, ch: string) => (ch.toLowerCase() === 'n' ? '\n' : ch)),
          // eslint-disable-next-line no-control-regex -- the controls the file drops
        ).toBe(title.replace(/\r\n|\r|\n/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ''));
      }),
    );
  });

  it('escapes backslashes and line breaks, and drops other control characters', () => {
    const ics = sessionIcs(s, 'a\\nb\r\nc\rd\u0007e', new Date('2026-12-16T12:00:00Z'));
    expect(ics).toContain('SUMMARY:a\\\\nb\\nc\\nde\r\n');
  });
});

describe('originalSessionId', () => {
  it('follows a reschedule chain back to its first session', () => {
    const rows = [
      { id: 'c', rescheduledFrom: 'b' },
      { id: 'b', rescheduledFrom: 'a' },
      { id: 'a', rescheduledFrom: null },
      { id: 'x' },
    ];
    expect(originalSessionId(rows, 'c')).toBe('a');
    expect(originalSessionId(rows, 'a')).toBe('a');
    expect(originalSessionId(rows, 'x')).toBe('x');
    expect(sessionUid(originalSessionId(rows, 'c'))).toBe('a@grantrogerswellness.com');
  });

  it('stops at a session it was not given, and at a loop', () => {
    expect(originalSessionId([{ id: 'b', rescheduledFrom: 'gone' }], 'b')).toBe('b');
    expect(
      originalSessionId(
        [
          { id: 'a', rescheduledFrom: 'b' },
          { id: 'b', rescheduledFrom: 'a' },
        ],
        'a',
      ),
    ).toBe('b');
  });
});
