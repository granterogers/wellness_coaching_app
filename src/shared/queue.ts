// The offline write queue's rules (brief §8): every write is optimistic, queued with a
// client-generated id and replayed in order when the app opens, comes back online or becomes
// visible. This module is pure: what a new write does to the queue, what an answer from the server
// means, and what the screen should show while writes are waiting. src/adapters/queue.ts stores
// the queue and sends it.
import type { LocalDate } from './time';

export type TickStatus = 'done' | 'partial';

export type QueuedWrite =
  | {
      kind: 'tick';
      id: string;
      itemId: string;
      day: LocalDate;
      tz: string;
      status: TickStatus;
      completedAt: string;
    }
  | { kind: 'untick'; id: string; itemId: string; day: LocalDate }
  | { kind: 'rest'; id: string; day: LocalDate }
  | { kind: 'unrest'; id: string; day: LocalDate }
  | { kind: 'feedback'; id: string; itemId: string; day: LocalDate; mood: number; note: string | null };

const sameTick = (a: QueuedWrite, itemId: string, day: LocalDate) =>
  (a.kind === 'tick' || a.kind === 'untick' || a.kind === 'feedback') && a.itemId === itemId && a.day === day;
const sameRest = (a: QueuedWrite, day: LocalDate) =>
  (a.kind === 'rest' || a.kind === 'unrest') && a.day === day;

/**
 * Adds a write to the queue, folding it into what's already waiting so the server only ever sees
 * what the person meant in the end:
 * - a tick replaces an earlier waiting tick of the same practice and day (the last one wins);
 * - undoing a tick that hasn't been sent yet just removes it, with its feedback; otherwise the
 *   undo waits behind whatever is already queued for that practice and day;
 * - rest days work the same way;
 * - feedback replaces earlier waiting feedback for the same tick.
 * Writes are never reordered, so a later write never overtakes an earlier one.
 */
export function enqueue(queue: readonly QueuedWrite[], write: QueuedWrite): QueuedWrite[] {
  switch (write.kind) {
    case 'tick':
      return [...queue.filter((w) => !(w.kind === 'tick' && sameTick(w, write.itemId, write.day))), write];
    case 'untick': {
      const waiting = queue.some((w) => w.kind === 'tick' && sameTick(w, write.itemId, write.day));
      if (!waiting) return [...queue, write];
      // Everything for this tick goes, and so does an older undo it was waiting behind: the server
      // still has to lose the tick that undo was for.
      const olderUndo = queue.find((w) => w.kind === 'untick' && sameTick(w, write.itemId, write.day));
      const rest = queue.filter((w) => !sameTick(w, write.itemId, write.day));
      return olderUndo ? [...rest, olderUndo] : rest;
    }
    case 'rest':
      return [...queue.filter((w) => !(w.kind === 'rest' && w.day === write.day)), write];
    case 'unrest': {
      const waiting = queue.some((w) => w.kind === 'rest' && w.day === write.day);
      if (!waiting) return [...queue, write];
      const olderUndo = queue.find((w) => w.kind === 'unrest' && w.day === write.day);
      const rest = queue.filter((w) => !sameRest(w, write.day));
      return olderUndo ? [...rest, olderUndo] : rest;
    }
    case 'feedback':
      return [
        ...queue.filter((w) => !(w.kind === 'feedback' && w.itemId === write.itemId && w.day === write.day)),
        write,
      ];
  }
}

/** What an answer to a sent write means for the queue. */
export type Outcome =
  /** Done (or already done): remove it and send the next. */
  | 'sent'
  /** Try again later (offline, the server busy or down); stop for now and keep the order. */
  | 'later'
  /** The session needs renewing; stop until it is. */
  | 'auth'
  /** The server will never accept it (logging closed, the programme ended): drop it. */
  | 'drop';

export interface Answer {
  /** HTTP status, or 0 when the request never got an answer. */
  status: number;
  /** Postgres error code, when there is one. */
  code?: string | null;
}

export function outcome({ status, code }: Answer): Outcome {
  if (status >= 200 && status < 300) return 'sent';
  if (code === '23505') return 'sent'; // a replay of something the server already has
  if (status === 0 || status === 408 || status === 425 || status === 429 || status >= 500) return 'later';
  if (status === 401) return 'auth';
  return 'drop';
}

/** The view of a practice's day once waiting writes are applied on top of the server's answer. */
export interface TickView {
  status: TickStatus | null;
  /** A write for it is still waiting to be sent. */
  queued: boolean;
}

export function tickView(
  server: TickStatus | null,
  queue: readonly QueuedWrite[],
  itemId: string,
  day: LocalDate,
): TickView {
  let status = server;
  let queued = false;
  for (const w of queue) {
    if (w.kind === 'tick' && sameTick(w, itemId, day)) {
      status = status === 'done' ? 'done' : w.status; // done stays done, as on the server
      queued = true;
    } else if (w.kind === 'untick' && sameTick(w, itemId, day)) {
      status = null;
      queued = true;
    }
  }
  return { status, queued };
}

export function restView(
  server: boolean,
  queue: readonly QueuedWrite[],
  day: LocalDate,
): { rest: boolean; queued: boolean } {
  let rest = server;
  let queued = false;
  for (const w of queue) {
    if (w.kind === 'rest' && w.day === day) {
      rest = true;
      queued = true;
    } else if (w.kind === 'unrest' && w.day === day) {
      rest = false;
      queued = true;
    }
  }
  return { rest, queued };
}
