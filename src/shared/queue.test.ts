import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { asLocalDate, type LocalDate } from './time';
import {
  enqueue,
  nextRelease,
  nextToSend,
  GIVE_UP_AFTER_FAULTS,
  GIVE_UP_AFTER_MS,
  afterAttempt,
  outcome,
  restView,
  serverFault,
  tickView,
  type QueuedWrite,
  type TickStatus,
  type TickWrite,
} from './queue';

const d = asLocalDate;
const day1 = d('2026-11-03');
const day2 = d('2026-11-04');
const tick = (id: string, itemId: string, day: LocalDate, status: TickStatus = 'done'): TickWrite => ({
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
    const q = enqueue(enqueue([], tick('a', 'i1', day1, 'partial')), tick('b', 'i1', day1, 'done'));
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

  it('changes a waiting tick where it stands, so its feedback still follows it', () => {
    let q: QueuedWrite[] = [];
    q = enqueue(q, tick('a', 'i1', day1, 'partial'));
    q = enqueue(q, { kind: 'feedback', id: 'f', itemId: 'i1', day: day1, mood: 3, note: null });
    q = enqueue(q, tick('b', 'i1', day1, 'done'));
    expect(q.map((w) => w.id)).toEqual(['b', 'f']);
  });

  it('keeps done as done when a waiting tick changes, as the server does', () => {
    const q = enqueue([tick('a', 'i1', day1, 'done')], tick('b', 'i1', day1, 'partial'));
    expect(q).toEqual([{ ...tick('b', 'i1', day1, 'done'), change: false }]);
  });

  it('undoing an unsent change of a tick the server has still undoes that tick', () => {
    let q: QueuedWrite[] = [{ ...tick('a', 'i1', day1, 'done'), change: true }];
    q = enqueue(q, { kind: 'feedback', id: 'f', itemId: 'i1', day: day1, mood: 3, note: null });
    q = enqueue(q, { kind: 'untick', id: 'u', itemId: 'i1', day: day1 });
    expect(q.map((w) => w.id)).toEqual(['u']);
    // A change of an unsent new tick is still new: undoing it leaves nothing to send.
    q = enqueue([tick('b', 'i1', day1, 'partial')], { ...tick('c', 'i1', day1, 'done'), change: true });
    expect(q).toEqual([{ ...tick('c', 'i1', day1, 'done'), change: false }]);
    expect(enqueue(q, { kind: 'untick', id: 'u2', itemId: 'i1', day: day1 })).toEqual([]);
  });

  it('still sends the undo of a write that may have reached the server', () => {
    const tried = { ...tick('a', 'i1', day1), tried: true };
    expect(enqueue([tried], { kind: 'untick', id: 'u', itemId: 'i1', day: day1 }).map((w) => w.id)).toEqual([
      'u',
    ]);
    expect(enqueue([tried], tick('b', 'i1', day1, 'partial'))).toEqual([
      { ...tick('b', 'i1', day1, 'done'), change: true },
    ]);
    const rest: QueuedWrite = { kind: 'rest', id: 'r', day: day1, tried: true };
    expect(enqueue([rest], { kind: 'unrest', id: 'x', day: day1 }).map((w) => w.id)).toEqual(['r', 'x']);
    const unrest: QueuedWrite = { kind: 'unrest', id: 'x', day: day1, tried: true };
    expect(enqueue([unrest], { kind: 'rest', id: 'r', day: day1 }).map((w) => w.id)).toEqual(['x', 'r']);
    // Repeating it keeps the mark, so a later undo is still sent.
    const again = enqueue([rest], { kind: 'rest', id: 'r2', day: day1 });
    expect(again).toEqual([{ kind: 'rest', id: 'r2', day: day1, tried: true }]);
    expect(enqueue(again, { kind: 'unrest', id: 'x2', day: day1 }).map((w) => w.id)).toEqual(['r2', 'x2']);
  });

  it('folds rest days: a waiting undo is cancelled, an unsent one removed', () => {
    let q: QueuedWrite[] = [];
    q = enqueue(q, { kind: 'rest', id: 'r1', day: day1 });
    q = enqueue(q, { kind: 'rest', id: 'r2', day: day1 });
    expect(q.map((w) => w.id)).toEqual(['r2']);
    expect(enqueue(q, { kind: 'unrest', id: 'x', day: day1 })).toEqual([]);
    // The server has the rest day: undo then redo sends nothing, so it can't be refused later.
    const undone = enqueue([], { kind: 'unrest', id: 'x1', day: day1 });
    expect(undone.map((w) => w.id)).toEqual(['x1']);
    expect(enqueue(undone, { kind: 'rest', id: 'r3', day: day1 })).toEqual([]);
  });

  it('replaces waiting feedback where it stands', () => {
    const f = (id: string, mood: number): QueuedWrite => ({
      kind: 'feedback',
      id,
      itemId: 'i1',
      day: day1,
      mood,
      note: null,
    });
    const q = enqueue([f('f1', 2), { kind: 'rest', id: 'r', day: day2 }], f('f2', 5));
    expect(q.map((w) => w.id)).toEqual(['f2', 'r']);
  });

  it('keeps that a voice or video note went with waiting feedback it replaces', () => {
    const f = (id: string, spoken?: boolean): QueuedWrite => ({
      kind: 'feedback',
      id,
      itemId: 'i1',
      day: day1,
      mood: 3,
      note: null,
      ...(spoken === undefined ? {} : { spoken }),
    });
    expect(enqueue([f('f1', true)], f('f2'))).toEqual([{ ...f('f2'), spoken: true }]);
    expect(enqueue([f('f1')], f('f2', true))).toEqual([f('f2', true)]);
    expect(enqueue([f('f1')], f('f2'))).toEqual([f('f2')]);
  });

  it('never folds into the write being sent', () => {
    const sending = tick('a', 'i1', day1, 'partial');
    expect(enqueue([sending], tick('b', 'i1', day1), 'a').map((w) => w.id)).toEqual(['a', 'b']);
    expect(
      enqueue([sending], { kind: 'untick', id: 'u', itemId: 'i1', day: day1 }, 'a').map((w) => w.id),
    ).toEqual(['a', 'u']);
    const rest: QueuedWrite = { kind: 'rest', id: 'r', day: day1 };
    expect(enqueue([rest], { kind: 'unrest', id: 'x', day: day1 }, 'r').map((w) => w.id)).toEqual(['r', 'x']);
    const unrest: QueuedWrite = { kind: 'unrest', id: 'x', day: day1 };
    expect(enqueue([unrest], { kind: 'rest', id: 'r', day: day1 }, 'x').map((w) => w.id)).toEqual(['x', 'r']);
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
    expect(outcome({ status: 425 })).toBe('later');
    expect(outcome({ status: 404, code: 'PGRST202' })).toBe('later');
    expect(outcome({ status: 401 })).toBe('auth');
    expect(outcome({ status: 403, code: '42501' })).toBe('drop');
    expect(outcome({ status: 400, code: '23514' })).toBe('drop');
    expect(outcome({ status: 404 })).toBe('drop');
  });

  it('gives up on a write the server keeps failing on, but never on being offline', () => {
    const now = new Date('2026-11-10T12:00:00Z');
    const justUnder = new Date(now.getTime() - GIVE_UP_AFTER_MS + 1).toISOString();
    const over = new Date(now.getTime() - GIVE_UP_AFTER_MS).toISOString();
    const enough = GIVE_UP_AFTER_FAULTS - 1; // this answer is the last fault needed
    const fault = { status: 500, code: 'XX000' };
    expect(outcome(fault, { failedSince: justUnder, faults: enough }, now)).toBe('later');
    expect(outcome(fault, { failedSince: over, faults: enough }, now)).toBe('drop');
    // A single blip after days offline drops nothing.
    expect(outcome(fault, { failedSince: over, faults: 1 }, now)).toBe('later');
    expect(outcome({ status: 404, code: 'PGRST202' }, { failedSince: over, faults: enough }, now)).toBe(
      'drop',
    );
    expect(outcome({ status: 0 }, { failedSince: over, faults: 99 }, now)).toBe('later');
    expect(outcome({ status: 500 }, {}, now)).toBe('later');
    expect(outcome({ status: 500 })).toBe('later');
  });

  it('remembers what an attempt that left a write waiting tells us', () => {
    const now = new Date('2026-11-10T12:00:00Z');
    const t = tick('a', 'i1', day1);
    expect(afterAttempt(t, { status: 401 }, now)).toBe(t);
    expect(afterAttempt(t, { status: 0 }, now)).toEqual({ ...t, tried: true });
    const once = afterAttempt(t, { status: 503 }, now);
    expect(once).toEqual({ ...t, tried: true, failedSince: now.toISOString(), faults: 1 });
    const later = new Date('2026-11-11T12:00:00Z');
    expect(afterAttempt(once, { status: 503 }, later)).toEqual({ ...once, faults: 2 });
    expect(afterAttempt(t, { status: 503 }).faults).toBe(1);
  });

  it('tells a server fault from no answer', () => {
    expect(serverFault({ status: 0 })).toBe(false);
    expect(serverFault({ status: 502 })).toBe(true);
    expect(serverFault({ status: 400, code: 'PGRST204' })).toBe(true);
    expect(serverFault({ status: 400, code: '23514' })).toBe(false);
    expect(serverFault({ status: 400 })).toBe(false);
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

// Model check: whatever someone does on the screen, offline or while writes are going out, the
// server ends up where the screen said it was, and the screen shows that all along. Writes go out
// one at a time from the head of the queue; an action can land while the head is on its way.
type Key = string;
interface Server {
  ticks: Map<Key, TickStatus>;
  rests: Set<LocalDate>;
  moods: Map<Key, number>;
}
const key = (itemId: string, day: LocalDate) => `${itemId}|${day}`;
/** What the server does with a write, as the real one does (feedback needs its tick). */
function apply(s: Server, w: QueuedWrite): void {
  const k = 'itemId' in w ? key(w.itemId, w.day) : '';
  if (w.kind === 'tick') s.ticks.set(k, s.ticks.get(k) === 'done' ? 'done' : w.status);
  if (w.kind === 'untick') {
    s.ticks.delete(k);
    s.moods.delete(k); // feedback goes with its completion
  }
  if (w.kind === 'rest') s.rests.add(w.day);
  if (w.kind === 'unrest') s.rests.delete(w.day);
  if (w.kind === 'feedback' && s.ticks.has(k)) s.moods.set(k, w.mood);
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
  what: fc.constantFrom('tick', 'change', 'feedback', 'rest', 'send'),
  item: fc.constantFrom(...items),
  day: fc.constantFrom(...days),
  status: fc.constantFrom<TickStatus>('done', 'partial'),
  mood: fc.integer({ min: 1, max: 5 }),
  // The head of the queue is on its way while this action lands. Then it arrives; or it is lost on
  // the way; or it arrives but its answer is lost. The last two look the same on the device: it
  // stays at the head, marked as tried, to be sent again.
  inFlight: fc.oneof(
    { arbitrary: fc.constant(true), weight: 3 },
    { arbitrary: fc.constant(false), weight: 1 },
  ),
  fate: fc.constantFrom('arrives', 'lost', 'answerLost', 'answerLost'),
});

describe('enqueue: model', () => {
  it('replaying the queue lands the server where the screen showed', () => {
    fc.assert(
      fc.property(arbStart, fc.array(arbAction, { maxLength: 30 }), (start, actions) => {
        const server: Server = { ticks: new Map(), rests: new Set(start.rests), moods: new Map() };
        for (const [i, dd, st] of start.ticks) server.ticks.set(key(i, dd), st);
        const intended: Server = {
          ticks: new Map(server.ticks),
          rests: new Set(server.rests),
          moods: new Map(),
        };
        const view = (i: string, dd: LocalDate) =>
          tickView(server.ticks.get(key(i, dd)) ?? null, queue, i, dd).status;
        const sendHead = (id?: string) => {
          const head = queue[0];
          if (!head || (id && head.id !== id)) return;
          apply(server, head);
          queue = queue.slice(1);
        };
        let queue: QueuedWrite[] = [];
        let n = 0;
        for (const a of actions) {
          const id = `w${n++}`;
          const k = key(a.item, a.day);
          if (a.what === 'send') {
            sendHead();
            continue;
          }
          const sending = a.inFlight ? (queue[0]?.id ?? null) : null;
          let write: QueuedWrite | null = null;
          if (a.what === 'rest') {
            const on = restView(server.rests.has(a.day), queue, a.day).rest;
            write = on ? { kind: 'unrest', id, day: a.day } : { kind: 'rest', id, day: a.day };
            if (on) intended.rests.delete(a.day);
            else intended.rests.add(a.day);
          } else if (a.what === 'feedback') {
            if (view(a.item, a.day)) {
              write = { kind: 'feedback', id, itemId: a.item, day: a.day, mood: a.mood, note: null };
              intended.moods.set(k, a.mood);
            }
          } else if (a.what === 'change') {
            // Long-press on a ticked practice: pick done or partial again (done stays done).
            const seen = view(a.item, a.day);
            if (seen) {
              write = { ...tick(id, a.item, a.day, a.status), change: true };
              intended.ticks.set(k, seen === 'done' ? 'done' : a.status);
            }
          } else if (view(a.item, a.day)) {
            write = { kind: 'untick', id, itemId: a.item, day: a.day };
            intended.ticks.delete(k);
            intended.moods.delete(k);
          } else {
            write = tick(id, a.item, a.day, a.status);
            intended.ticks.set(k, a.status);
          }
          if (write) queue = enqueue(queue, write, sending);
          if (sending && a.fate === 'arrives') sendHead(sending);
          else if (sending && queue[0]?.id === sending) {
            if (a.fate === 'answerLost') apply(server, queue[0]);
            queue = [afterAttempt(queue[0], { status: 0 }), ...queue.slice(1)];
          }
          for (const i of items)
            for (const dd of days) expect(view(i, dd)).toBe(intended.ticks.get(key(i, dd)) ?? null);
          for (const dd of days)
            expect(restView(server.rests.has(dd), queue, dd).rest).toBe(intended.rests.has(dd));
        }
        while (queue.length > 0) sendHead();
        expect([...server.ticks].sort()).toEqual([...intended.ticks].sort());
        expect([...server.rests].sort()).toEqual([...intended.rests].sort());
        expect([...server.moods].sort()).toEqual([...intended.moods].sort());
      }),
      // Writes in flight with a lost answer are rare in random runs; enough runs to reach them.
      { numRuns: 5000 },
    );
  });
});

describe('held writes', () => {
  const now = new Date('2026-11-03T09:00:00Z');
  const later = '2026-11-03T09:00:05Z';
  const past = '2026-11-03T08:59:59Z';
  const untick = (id: string, itemId: string, holdUntil?: string): QueuedWrite => ({
    kind: 'untick',
    id,
    itemId,
    day: day1,
    ...(holdUntil ? { holdUntil } : {}),
  });

  it('sends the first write that is not held, never past a held write about the same thing', () => {
    const queue = [untick('u', 'a', later), tick('t', 'a', day1), tick('b', 'b', day1)];
    expect(nextToSend(queue, now)?.id).toBe('b');
    expect(nextToSend([untick('u', 'a', later), tick('t', 'a', day1)], now)).toBeUndefined();
    expect(nextToSend([untick('u', 'a', past), tick('t', 'a', day1)], now)?.id).toBe('u');
    const rest: QueuedWrite = { kind: 'rest', id: 'r', day: day1, holdUntil: later };
    expect(nextToSend([rest, { kind: 'unrest', id: 'x', day: day1 }, tick('t', 'a', day1)], now)?.id).toBe(
      't',
    );
    expect(nextToSend([], now)).toBeUndefined();
  });

  it('says when the earliest hold ends', () => {
    expect(nextRelease([untick('u', 'a', later), untick('v', 'b', '2026-11-03T09:00:03Z')], now)).toBe(
      Date.parse('2026-11-03T09:00:03Z'),
    );
    expect(nextRelease([untick('u', 'a', past), tick('t', 'b', day1)], now)).toBeNull();
  });

  it('sends exactly the first write that is neither held nor behind a held write about the same thing', () => {
    const days = [day1, day2];
    const write = fc
      .record({
        kind: fc.constantFrom('tick', 'untick', 'feedback', 'rest', 'unrest', 'reflection', 'message'),
        item: fc.constantFrom('a', 'b'),
        day: fc.constantFrom(...days),
        hold: fc.constantFrom<string | undefined>(undefined, later, past),
        n: fc.nat(),
      })
      .map(({ kind, item, day, hold, n }): QueuedWrite => {
        const base = { id: `${kind}-${n}`, day, ...(hold ? { holdUntil: hold } : {}) };
        if (kind === 'tick') return { ...tick(base.id, item, day), ...base };
        if (kind === 'untick') return { kind, itemId: item, ...base };
        if (kind === 'feedback') return { kind, itemId: item, mood: 3, note: null, ...base };
        if (kind === 'reflection') return { kind, mood: 4, text: null, ...base };
        if (kind === 'message')
          return {
            kind,
            id: base.id,
            coachId: item,
            body: 'Hello',
            sentAt: now.toISOString(),
            ...(hold ? { holdUntil: hold } : {}),
          };
        return { kind, ...base };
      });
    // Written apart from the module's own key, so a key that forgets the day or a kind fails here.
    const about = (w: QueuedWrite) =>
      w.kind === 'rest' || w.kind === 'unrest'
        ? `rest/${w.day}`
        : w.kind === 'reflection'
          ? `week/${w.day}`
          : w.kind === 'message'
            ? `thread/${w.coachId}`
            : `${w.itemId}/${w.day}`;
    const heldNow = (w: QueuedWrite) => w.holdUntil === later;
    fc.assert(
      fc.property(fc.array(write, { maxLength: 10 }), (queue) => {
        const expected = queue.find(
          (w, i) => !heldNow(w) && !queue.slice(0, i).some((e) => heldNow(e) && about(e) === about(w)),
        );
        expect(nextToSend(queue, now)).toBe(expected);
      }),
    );
  });
});

describe('reflections in the queue', () => {
  const reflection = (
    id: string,
    day: LocalDate,
    mood: number | null,
    text: string | null = null,
  ): QueuedWrite => ({
    kind: 'reflection',
    id,
    day,
    mood,
    text,
  });

  it('a later reflection for the same week replaces a waiting one where it stands', () => {
    const queue = enqueue(
      [reflection('r1', day1, 3), tick('t', 'a', day1)],
      reflection('r2', day1, 4, 'Good'),
    );
    expect(queue.map((w) => w.id)).toEqual(['r2', 't']);
    expect(queue[0]).toMatchObject({ mood: 4, text: 'Good' });
  });

  it('another week’s is kept apart, and one on its way is never replaced', () => {
    expect(enqueue([reflection('r1', day1, 3)], reflection('r2', day2, 4)).map((w) => w.id)).toEqual([
      'r1',
      'r2',
    ]);
    expect(enqueue([reflection('r1', day1, 3)], reflection('r2', day1, 4), 'r1').map((w) => w.id)).toEqual([
      'r1',
      'r2',
    ]);
  });

  it('leaves ticks and rest days as they are', () => {
    const queue = [reflection('r', day1, 2)];
    expect(tickView(null, queue, 'a', day1)).toEqual({ status: null, queued: false });
    expect(restView(false, queue, day1)).toEqual({ rest: false, queued: false });
  });
});

describe('messages in the queue (DECISIONS 2026-12-30)', () => {
  const message = (id: string, coachId = 'c1', holdUntil?: string): QueuedWrite => ({
    kind: 'message',
    id,
    coachId,
    body: `Hello ${id}`,
    sentAt: '2026-11-03T09:00:00Z',
    ...(holdUntil ? { holdUntil } : {}),
  });
  const now = new Date('2026-11-03T09:00:00Z');

  it('keeps every message, in the order written, never folding one into another', () => {
    let q: QueuedWrite[] = [];
    q = enqueue(q, message('m1'));
    q = enqueue(q, tick('t', 'i1', day1));
    q = enqueue(q, message('m2'));
    q = enqueue(q, message('m3'));
    expect(q.map((w) => w.id)).toEqual(['m1', 't', 'm2', 'm3']);
  });

  it('adds the same message once, even while it is on its way', () => {
    const q = enqueue([message('m1')], message('m1'));
    expect(q.map((w) => w.id)).toEqual(['m1']);
    expect(enqueue([message('m1')], message('m1'), 'm1').map((w) => w.id)).toEqual(['m1']);
  });

  it('sends a thread’s messages in order: none passes a held one to the same coach', () => {
    const later = '2026-11-03T09:00:05Z';
    expect(nextToSend([message('m1', 'c1', later), message('m2', 'c1')], now)).toBeUndefined();
    expect(nextToSend([message('m1', 'c1', later), message('m2', 'c2')], now)?.id).toBe('m2');
    expect(nextToSend([message('m1', 'c1', later), tick('t', 'i1', day1)], now)?.id).toBe('t');
  });

  it('counts a replay the server already has as sent, and a closed conversation as refused', () => {
    expect(outcome({ status: 201 })).toBe('sent');
    expect(outcome({ status: 409, code: '23505' })).toBe('sent');
    expect(outcome({ status: 403, code: '42501' })).toBe('drop');
    expect(outcome({ status: 0 })).toBe('later');
  });
});
