import { describe, expect, it } from 'vitest';
import { outcome, refusalOf, type Answer, type QueuedWrite } from './queue';
import { asLocalDate } from './time';

const day = asLocalDate('2026-12-22');
const rest: QueuedWrite = { kind: 'rest', id: 'r', day };
const tick: QueuedWrite = {
  kind: 'tick',
  id: 't',
  itemId: 'i1',
  day,
  tz: 'Europe/London',
  status: 'done',
  completedAt: '2026-12-22T08:00:00Z',
};
const feedback: QueuedWrite = { kind: 'feedback', id: 'f', itemId: 'i1', day, mood: 4, note: null };
const reflection: QueuedWrite = {
  kind: 'reflection',
  id: 'w',
  day: asLocalDate('2026-12-21'),
  mood: 3,
  text: null,
};

// The guards' messages, as the migrations raise them (supabase/migrations/20261218000000_logging.sql
// and 20261217000000_programmes.sql). A change there must change these too.
const RLS = {
  status: 403,
  code: '42501',
  message: 'new row violates row-level security policy for table "rest_days"',
};
const USED = { status: 400, code: '23514', message: 'the rest days for that week are used' };
const OUT_OF_RANGE = { status: 400, code: '23514', message: 'a rest day is for today or the past week' };
const NOT_IN_PROGRAMME = {
  status: 400,
  code: '23514',
  message: "that practice isn't in your programme on 2026-12-22",
};
const NOT_YOURS = { status: 400, code: '23514', message: "that tick isn't yours to describe" };
const NOT_STARTED = { status: 400, code: '23514', message: "that day hasn't started yet" };

describe('refusalOf', () => {
  it('tells a used rest-day allowance from other refused rest days', () => {
    expect(refusalOf(rest, USED)).toBe('rest-allowance');
    expect(refusalOf(rest, OUT_OF_RANGE)).toBe('other');
    expect(refusalOf(rest, { status: 400, code: '23514' })).toBe('other');
    // The same words on another kind of write aren't about rest days.
    expect(refusalOf(reflection, USED)).toBe('other');
  });

  it('reads an RLS refusal as logging closed, whatever the write', () => {
    for (const write of [rest, tick, feedback, reflection])
      expect(refusalOf(write, RLS)).toBe('logging-closed');
    // Only RLS's own code says so: a bare 403 could be anything.
    expect(refusalOf(tick, { status: 403 })).toBe('other');
    expect(refusalOf(tick, { status: 403, code: null })).toBe('other');
  });

  it('reads a practice no longer in the programme as the programme changed, for ticks and feelings', () => {
    expect(refusalOf(tick, NOT_IN_PROGRAMME)).toBe('programme-changed');
    expect(refusalOf(feedback, NOT_YOURS)).toBe('programme-changed');
    expect(refusalOf(rest, NOT_IN_PROGRAMME)).toBe('other');
    expect(refusalOf(tick, NOT_STARTED)).toBe('other');
  });

  it('calls anything else other', () => {
    const others: Answer[] = [
      { status: 404 },
      { status: 400, code: '22023', message: 'unknown time zone' },
      { status: 500, code: 'XX000', message: 'boom' },
      { status: 400, code: '23514', message: null },
    ];
    for (const answer of others) expect(refusalOf(tick, answer)).toBe('other');
  });

  it('classifies only what the queue drops', () => {
    for (const answer of [RLS, USED, NOT_IN_PROGRAMME]) expect(outcome(answer)).toBe('drop');
  });
});
