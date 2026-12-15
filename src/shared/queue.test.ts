import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { asLocalDate, type LocalDate } from './time';
import { enqueue, outcome, restView, tickView, type QueuedWrite, type TickStatus } from './queue';

const d = asLocalDate;
const day1 = d('2026-11-03');
const day2 = d('2026-11-04');
const tick = (id: string, itemId: string, day: LocalDate, status: TickStatus = 'done'): QueuedWrite => ({
  kind: 'tick',
  id,
  itemId,
  day,
  tz: 'Europe/London',
  status,
  completedAt: `${day}T08:00:00Z`,
});

describe('enqueue', () => {
  it('lets the last tick of a practice and day win', () => {
    const q = enqueue(enqueue([], tick('a', 'i1', day1, 'done')), tick('b', 'i1', day1, 'partial'));
    expect(q.map((w) => w.id)).toEqual(['b']);
  });

  it('drops an unsent tick and its feedback on undo, and keeps other writes in order', () => {
    let q: QueuedWrite[] = [];
    q = enqueue(q, tick('a', 'i1', day1));
    q = enqueue(q, { kind: 'rest', id: 'r', day: day2 });
    q = enqueue(q, { kind: 'feedback', id: 'f', itemId: 'i1', day: day1, mood: 4, note: null });
    q = enqueue(q, { kind: 'untick', id: 'u', itemId: 'i1', day: day1 });
    expect(q.map((w) => w.id)).toEqual(['r']);
  });

  it('queues an undo of a tick the server already has', () => {
    expect(enqueue([], { kind: 'untick', id: 'u', itemId: 'i1', day: day1 }).map((w) => w.id)).toEqual(['u']);
  });

  it('keeps an older undo when a re-tick is undone again', () => {
    let q: QueuedWrite[] = [{ kind: 'untick', id: 'u1', itemId: 'i1', day: day1 }];
    q = enqueue(q, tick('a', 'i1', day1, 'partial'));
    q = enqueue(q, { kind: 'untick', id: 'u2', itemId: 'i1', day: day1 });
    expect(q.map((w) => w.id)).toEqual(['u1']);
  });

  it('folds rest days the same way, and replaces feedback', () => {
    let q: QueuedWrite[] = [];
    q = enqueue(q, { kind: 'rest', id: 'r1', day: day1 });
    q = enqueue(q, { kind: 'rest', id: 'r2', day: day1 });
    expect(q.map((w) => w.id)).toEqual(['r2']);
    expect(enqueue(q, { kind: 'unrest', id: 'x', day: day1 })).toEqual([]);
    const withUndo = enqueue([{ kind: 'unrest', id: 'x1', day: day1 }], {
      kind: 'rest',
      id: 'r3',
      day: day1,
    });
    expect(enqueue(withUndo, { kind: 'unrest', id: 'x2', day: day1 }).map((w) => w.id)).toEqual(['x1']);
    expect(enqueue([], { kind: 'unrest', id: 'x3', day: day1 }).map((w) => w.id)).toEqual(['x3']);
    const f = (id: string, mood: number): QueuedWrite => ({
      kind: 'feedback',
      id,
      itemId: 'i1',
      day: day1,
      mood,
      note: null,
    });
    expect(enqueue([f('f1', 2)], f('f2', 5)).map((w) => w.id)).toEqual(['f2']);
  });
});

describe('outcome', () => {
  it("reads the server's answer", () => {
    expect(outcome({ status: 200 })).toBe('sent');
    expect(outcome({ status: 201 })).toBe('sent');
    expect(outcome({ status: 409, code: '23505' })).toBe('sent');
    expect(outcome({ status: 0 })).toBe('later');
    expect(outcome({ status: 503 })).toBe('later');
    expect(outcome({ status: 429 })).toBe('later');
    expect(outcome({ status: 408 })).toBe('later');
    expect(outcome({ status: 401 })).toBe('auth');
    expect(outcome({ status: 403, code: '42501' })).toBe('drop');
    expect(outcome({ status: 400, code: '23514' })).toBe('drop');
  });
});

describe('views', () => {
  it('shows waiting writes on top of the server', () => {
    expect(tickView(null, [tick('a', 'i1', day1, 'partial')], 'i1', day1)).toEqual({
      status: 'partial',
      queued: true,
    });
    expect(tickView('done', [tick('a', 'i1', day1, 'partial')], 'i1', day1)).toEqual({
      status: 'done',
      queued: true,
    });
    expect(tickView('done', [], 'i1', day1)).toEqual({ status: 'done', queued: false });
    expect(tickView('done', [tick('a', 'i2', day1)], 'i1', day1)).toEqual({ status: 'done', queued: false });
    expect(restView(false, [{ kind: 'rest', id: 'r', day: day1 }], day1)).toEqual({
      rest: true,
      queued: true,
    });
    expect(restView(true, [{ kind: 'unrest', id: 'r', day: day1 }], day1)).toEqual({
      rest: false,
      queued: true,
    });
    expect(restView(true, [{ kind: 'rest', id: 'r', day: day2 }], day1)).toEqual({
      rest: true,
      queued: false,
    });
  });
});

// Model check: whatever someone does on the screen, offline, replaying the folded queue against the
// server leaves the server where the screen said it was, and the screen shows that all along.
type Key = string;
interface Server {
  ticks: Map<Key, TickStatus>;
  rests: Set<LocalDate>;
}
const key = (itemId: string, day: LocalDate) => `${itemId}|${day}`;
function apply(s: Server, w: QueuedWrite): void {
  const k = 'itemId' in w ? key(w.itemId, w.day) : '';
  if (w.kind === 'tick') s.ticks.set(k, s.ticks.get(k) === 'done' ? 'done' : w.status);
  if (w.kind === 'untick') s.ticks.delete(k);
  if (w.kind === 'rest') s.rests.add(w.day);
  if (w.kind === 'unrest') s.rests.delete(w.day);
}
const items = ['i1', 'i2'];
const days = [day1, day2];
const arbStart = fc.record({
  ticks: fc.array(
    fc.tuple(
      fc.constantFrom(...items),
      fc.constantFrom(...days),
      fc.constantFrom<TickStatus>('done', 'partial'),
    ),
  ),
  rests: fc.subarray(days),
});
const arbAction = fc.record({
  item: fc.constantFrom(...items),
  day: fc.constantFrom(...days),
  status: fc.constantFrom<TickStatus>('done', 'partial'),
  rest: fc.boolean(),
  mood: fc.integer({ min: 1, max: 5 }),
  feedback: fc.boolean(),
});

describe('enqueue: model', () => {
  it('replaying the queue lands the server where the screen showed', () => {
    fc.assert(
      fc.property(arbStart, fc.array(arbAction, { maxLength: 25 }), (start, actions) => {
        const server: Server = { ticks: new Map(), rests: new Set(start.rests) };
        for (const [i, dd, st] of start.ticks) server.ticks.set(key(i, dd), st);
        const intended: Server = { ticks: new Map(server.ticks), rests: new Set(server.rests) };
        let queue: QueuedWrite[] = [];
        let n = 0;
        for (const a of actions) {
          const id = `w${n++}`;
          if (a.rest) {
            const on = restView(server.rests.has(a.day), queue, a.day).rest;
            queue = enqueue(
              queue,
              on ? { kind: 'unrest', id, day: a.day } : { kind: 'rest', id, day: a.day },
            );
            if (on) intended.rests.delete(a.day);
            else intended.rests.add(a.day);
          } else if (a.feedback) {
            if (tickView(server.ticks.get(key(a.item, a.day)) ?? null, queue, a.item, a.day).status)
              queue = enqueue(queue, {
                kind: 'feedback',
                id,
                itemId: a.item,
                day: a.day,
                mood: a.mood,
                note: null,
              });
          } else {
            const seen = tickView(server.ticks.get(key(a.item, a.day)) ?? null, queue, a.item, a.day).status;
            if (seen) {
              queue = enqueue(queue, { kind: 'untick', id, itemId: a.item, day: a.day });
              intended.ticks.delete(key(a.item, a.day));
            } else {
              queue = enqueue(queue, tick(id, a.item, a.day, a.status));
              intended.ticks.set(key(a.item, a.day), a.status);
            }
          }
          for (const i of items)
            for (const dd of days) {
              const view = tickView(server.ticks.get(key(i, dd)) ?? null, queue, i, dd).status;
              expect(view).toBe(intended.ticks.get(key(i, dd)) ?? null);
            }
        }
        for (const w of queue) apply(server, w);
        expect([...server.ticks].sort()).toEqual([...intended.ticks].sort());
        expect([...server.rests].sort()).toEqual([...intended.rests].sort());
      }),
    );
  });
});
