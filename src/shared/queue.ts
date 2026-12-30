// The offline write queue's rules (brief §8): every write is optimistic, queued with a
// client-generated id and replayed in order (per practice and day) when the app opens, comes back online or becomes
// visible. This module is pure: what a new write does to the queue, what an answer from the server
// means, and what the screen should show while writes are waiting. src/adapters/queue.ts stores
// the queue and sends it.
import type { AnswerWrite } from './checkin';
import type { LocalDate } from './time';

export type TickStatus = 'done' | 'partial';

/** What earlier attempts to send a write left behind. */
export interface Retry {
  /**
   * It was sent at least once without a clear answer (none, or a server fault), so the server may
   * have it: an undo must still be sent, never just cancel it.
   */
  tried?: boolean;
  /** When the server first answered it with a fault worth retrying. */
  failedSince?: string;
  /** How many such faults so far. */
  faults?: number;
}

/** A write kept back for a while (an undo offer still showing). */
export interface Hold {
  /** Not sent before this instant (ISO). Stored, so a closed app still sends it later. */
  holdUntil?: string;
}

export type QueuedWrite = Retry &
  Hold &
  (
    | {
        kind: 'tick';
        id: string;
        itemId: string;
        day: LocalDate;
        tz: string;
        status: TickStatus;
        completedAt: string;
        /** It changes a tick the screen already showed (done ⇄ partial), rather than adding one. */
        change?: boolean;
      }
    | { kind: 'untick'; id: string; itemId: string; day: LocalDate }
    | { kind: 'rest'; id: string; day: LocalDate }
    | { kind: 'unrest'; id: string; day: LocalDate }
    | {
        kind: 'feedback';
        id: string;
        itemId: string;
        day: LocalDate;
        mood: number;
        note: string | null;
        /** A voice or video note was sent from the feeling's sheet (DECISIONS 2026-12-28). */
        spoken?: boolean;
      }
    /**
     * The weekly reflection; `day` is the Monday of the week it is about. With the coach's check-in
     * questions, the answers that changed too (DECISIONS 2026-12-30): a mood and words both emptied
     * then remove the reflection, and `answersOnly` (only answers changed) leaves it as it is.
     */
    | {
        kind: 'reflection';
        id: string;
        day: LocalDate;
        mood: number | null;
        text: string | null;
        answers?: AnswerWrite[];
        answersOnly?: true;
      }
    /** A message to the client's coach (DECISIONS 2026-12-30): written once, sent in the order written. */
    | { kind: 'message'; id: string; coachId: string; body: string; sentAt: string }
  );

export type TickWrite = Extract<QueuedWrite, { kind: 'tick' }>;

const sameTick = (a: QueuedWrite, itemId: string, day: LocalDate) =>
  (a.kind === 'tick' || a.kind === 'untick' || a.kind === 'feedback') && a.itemId === itemId && a.day === day;

/**
 * Adds a write to the queue, folding it into what's already waiting so the server only ever sees
 * what the person meant in the end:
 * - a tick replaces an earlier waiting tick of the same practice and day where it stands, so
 *   feedback queued after it stays after it (the last tick wins);
 * - undoing a new tick that hasn't been sent yet just removes it, with its feedback; otherwise
 *   (the tick was sent, or only changed one the server has) the undo is queued too;
 * - marking a rest day cancels a waiting undo of it (the server still has it); undoing a rest day
 *   that hasn't been sent removes it;
 * - feedback replaces earlier waiting feedback for the same tick, where it stands (keeping that a
 *   voice or video note went with it);
 * - a reflection replaces an earlier waiting one for the same week, where it stands (keeping the
 *   earlier one's answers to check-in questions the new one doesn't name);
 * - a message is always added: each is its own, never folded into another.
 * `sending` is the write on its way to the server right now: it counts as sent, so nothing folds
 * into it or removes it. Writes are never reordered here; when sending, a write may only pass a
 * held one about something else (nextToSend), so nothing overtakes a write it depends on.
 *
 * Undoing a tick that has reached the server and then ticking again still sends a delete and a
 * new tick: the server's status isn't known here, and done can't go back to partial there.
 */
export function enqueue(
  queue: readonly QueuedWrite[],
  write: QueuedWrite,
  sending: string | null = null,
): QueuedWrite[] {
  /** Where the latest write matching `match` is, if it is still waiting (not on its way). */
  const latest = (match: (w: QueuedWrite) => boolean): number => {
    for (let i = queue.length - 1; i >= 0; i--) {
      const w = queue[i] as QueuedWrite;
      if (match(w)) return w.id === sending ? -1 : i;
    }
    return -1;
  };
  const without = (at: number) => queue.filter((_, i) => i !== at);
  const put = (at: number, w: QueuedWrite) => queue.map((x, i) => (i === at ? w : x));

  switch (write.kind) {
    case 'tick': {
      const at = latest(
        (w) => (w.kind === 'tick' || w.kind === 'untick') && sameTick(w, write.itemId, write.day),
      );
      const was = queue[at];
      if (was?.kind !== 'tick') return [...queue, write];
      // Changing an unsent new tick is still a new tick; changing a change, or a tick the server
      // may already have, is a change. Done stays done, as on the server, so the screen never
      // shows what the server won't keep.
      return put(at, {
        ...write,
        status: was.status === 'done' ? 'done' : write.status,
        change: (was.change ?? false) || (was.tried ?? false),
      });
    }
    case 'untick': {
      const at = latest(
        (w) => (w.kind === 'tick' || w.kind === 'untick') && sameTick(w, write.itemId, write.day),
      );
      const was = queue[at];
      if (was?.kind !== 'tick') return [...queue, write];
      // The unsent tick goes, with the feedback queued after it. If it only changed a tick the
      // server has, or may have reached the server already, the server still has to lose it.
      const kept = queue.filter(
        (w, i) => !(i === at || (i > at && w.kind === 'feedback' && sameTick(w, write.itemId, write.day))),
      );
      return was.change || was.tried ? [...kept, write] : kept;
    }
    case 'feedback': {
      const at = latest((w) => sameTick(w, write.itemId, write.day));
      const was = queue[at];
      if (was?.kind !== 'feedback') return [...queue, write];
      // A recorded note that went with the earlier one still went: never taken away.
      return put(at, was.spoken && !write.spoken ? { ...write, spoken: true } : write);
    }
    case 'reflection': {
      const at = latest((w) => w.kind === 'reflection' && w.day === write.day);
      const was = queue[at];
      if (was?.kind !== 'reflection') return [...queue, write];
      // Answers to questions the new one doesn't name are still to be sent, and so is a waiting
      // mood or words when the new one changes only answers.
      const kept = (was.answers ?? []).filter((a) => !write.answers?.some((b) => b.question === a.question));
      let merged = write;
      if (write.answersOnly && !was.answersOnly) {
        merged = { ...write, mood: was.mood, text: was.text };
        delete merged.answersOnly;
      }
      return put(at, kept.length ? { ...merged, answers: [...kept, ...(write.answers ?? [])] } : merged);
    }
    case 'message':
      // A message written twice (a retry of the same tap) is still one.
      return queue.some((w) => w.id === write.id) ? [...queue] : [...queue, write];
    case 'rest':
    case 'unrest': {
      const at = latest((w) => (w.kind === 'rest' || w.kind === 'unrest') && w.day === write.day);
      const was = queue[at];
      if (!was) return [...queue, write];
      // Repeating a waiting write replaces it. Undoing one cancels it, unless it may have reached
      // the server already: then the undo is sent too.
      if (was.kind === write.kind) return put(at, was.tried ? { ...write, tried: true } : write);
      return was.tried ? [...queue, write] : without(at);
    }
  }
}

/**
 * What a write is about: a practice's day, a day's rest, a week's reflection or a thread. One key
 * keeps order.
 */
function keyOf(w: QueuedWrite): string {
  if (w.kind === 'rest' || w.kind === 'unrest') return `rest:${w.day}`;
  if (w.kind === 'reflection') return `reflection:${w.day}`;
  if (w.kind === 'message') return `message:${w.coachId}`;
  return `item:${w.itemId}:${w.day}`;
}

const isHeld = (w: QueuedWrite, now: number) => w.holdUntil !== undefined && Date.parse(w.holdUntil) > now;

/**
 * The write to send next: the first that isn't held, and that no held write about the same thing
 * comes before (so a held untick never lets its practice's later writes overtake it).
 */
export function nextToSend(queue: readonly QueuedWrite[], now: Date = new Date()): QueuedWrite | undefined {
  const t = now.getTime();
  const blocked = new Set<string>();
  for (const w of queue) {
    if (isHeld(w, t)) blocked.add(keyOf(w));
    else if (!blocked.has(keyOf(w))) return w;
  }
  return undefined;
}

/** When the earliest held write may go, if any is held. */
export function nextRelease(queue: readonly QueuedWrite[], now: Date = new Date()): number | null {
  const t = now.getTime();
  const times = queue.filter((w) => isHeld(w, t)).map((w) => Date.parse(w.holdUntil as string));
  return times.length ? Math.min(...times) : null;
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
  /** Postgres or PostgREST error code, when there is one. */
  code?: string | null;
  /** The server's error message, when there is one (only to tell refusals apart, never logged). */
  message?: string | null;
  /**
   * The write landed, but not all of it: a reflection whose check-in answer was refused because the
   * coach removed or changed that question meanwhile.
   */
  partial?: boolean;
}

/** How long a write the server keeps failing on may hold up the queue before it is dropped. */
export const GIVE_UP_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The server answered, but with a fault that may clear: busy, down, or an API that doesn't match
 * this copy of the app yet (PostgREST's PGRST2xx schema errors, e.g. after a release while an old
 * shell is still open).
 */
export function serverFault({ status, code }: Answer): boolean {
  if (status === 0) return false;
  return (
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status >= 500 ||
    (code?.startsWith('PGRST2') ?? false)
  );
}

/** How many server faults a write must have met before it can be dropped. */
export const GIVE_UP_AFTER_FAULTS = 5;

/**
 * Reads an answer. A fault that may clear is retried, but once the server has failed on the same
 * write GIVE_UP_AFTER_FAULTS times over at least GIVE_UP_AFTER_MS it is dropped, so one bad write
 * can't hold back every later one for good (and a single blip after days offline drops nothing).
 * No answer at all (offline) is always retried.
 */
export function outcome(answer: Answer, retry: Retry = {}, now: Date = new Date()): Outcome {
  const { status, code } = answer;
  if (status >= 200 && status < 300) return 'sent';
  if (code === '23505') return 'sent'; // a replay of something the server already has
  if (status === 0) return 'later';
  if (status === 401) return 'auth';
  if (serverFault(answer)) {
    const since = retry.failedSince ? Date.parse(retry.failedSince) : now.getTime();
    const faults = (retry.faults ?? 0) + 1;
    return faults >= GIVE_UP_AFTER_FAULTS && now.getTime() - since >= GIVE_UP_AFTER_MS ? 'drop' : 'later';
  }
  return 'drop';
}

/**
 * Why the server refused a write for good (`drop`), so the screen that made it can say so:
 * - `rest-allowance`: this week's rest days are used (the rest-day guard, 23514);
 * - `logging-closed`: RLS said no (42501), so logging is closed (the health-data consent
 *   withdrawn, or coaching ended for writes the programme guards don't see first);
 * - `programme-changed`: the practice isn't in the client's programme on that day any more (the
 *   programme ended, with coaching or replaced by another, or the practice was revised; the
 *   completion and feedback guards, 23514);
 * - `question-changed`: a reflection landed, but an answer to a check-in question didn't (the
 *   coach removed or changed the question meanwhile; an `Answer` that is `partial`);
 * - `other`: anything else (a day out of range, a server that kept failing for days, feedback
 *   whose tick never landed).
 * Guard errors share 23514, so they are told apart by the guards' messages (the migrations'
 * `raise exception` texts, pinned in the tests).
 */
export type Refusal =
  'rest-allowance' | 'logging-closed' | 'programme-changed' | 'question-changed' | 'other';

export function refusalOf(write: QueuedWrite, { code, message, partial }: Answer): Refusal {
  if (partial) return 'question-changed';
  if (code === '42501') return 'logging-closed';
  if (code !== '23514' || !message) return 'other';
  if (write.kind === 'rest' && message.includes('rest days for that week are used')) return 'rest-allowance';
  if (
    (write.kind === 'tick' || write.kind === 'feedback') &&
    (message.includes("isn't in your programme") || message.includes("isn't yours to describe"))
  )
    return 'programme-changed';
  return 'other';
}

/** What a write remembers after an attempt that left it waiting (`later`). */
export function afterAttempt(write: QueuedWrite, answer: Answer, now: Date = new Date()): QueuedWrite {
  if (answer.status === 401) return write; // refused before it could do anything
  if (!serverFault(answer)) return { ...write, tried: true };
  return {
    ...write,
    tried: true,
    failedSince: write.failedSince ?? now.toISOString(),
    faults: (write.faults ?? 0) + 1,
  };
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
