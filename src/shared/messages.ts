// Written messages between a client and their coach (DECISIONS 2026-12-30): one thread per
// coaching link, plain text, never edited. This module is pure: what a draft may be sent as, how
// the thread reads once messages still waiting on the device are added, what is unread, and how the
// thread is grouped by day. The screens (src/client/Messages.tsx, src/coach/client/MessagesSection.tsx)
// read and write through Supabase.
import { localDateIn, type LocalDate } from './time';

/** The longest message, in characters as the database counts them (the table's check). */
export const MESSAGE_MAX = 2000;
/** From how many characters the box shows how many are left. */
export const MESSAGE_COUNT_FROM = 1800;

export type MessageSender = 'coach' | 'client';

/** What a coach's message answers, if anything: a voice or video note, or a weekly reflection. */
export type ReplyTarget = { kind: 'voice'; id: number } | { kind: 'reflection'; id: number };

export interface Message {
  id: string;
  sender: MessageSender;
  body: string;
  createdAt: string;
  readAt: string | null;
  /** The id the sending device gave it, so a copy still waiting on the device isn't shown twice. */
  writeId: string | null;
  replyTo: ReplyTarget | null;
}

/** A message on the screen: one the server has, or one still waiting on this device. */
export interface ThreadEntry extends Message {
  /** Still on this device, sent when it can be. */
  waiting: boolean;
}

/** A message waiting on this device (the client's offline queue). */
export interface WaitingMessage {
  id: string;
  body: string;
  sentAt: string;
}

/** A message's length as the database counts it (characters, not UTF-16 units), once trimmed. */
export const messageLength = (text: string): number => Array.from(text.trim()).length;

/** What a draft is sent as: trimmed, or null when it is empty or too long to send. */
export function messageBody(text: string): string | null {
  const body = text.trim();
  if (body === '' || messageLength(body) > MESSAGE_MAX) return null;
  return body;
}

/** The order of a thread: oldest first, ties by id, so every device shows the same order. */
function byTime(a: Message, b: Message): number {
  const t = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (t !== 0) return t;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The thread as the screen shows it: the server's messages, then those still waiting on this
 * device (from `sender`), in the order written. A waiting message the server already has (the same
 * write id) shows once, as the server's.
 */
export function threadView(
  server: readonly Message[],
  waiting: readonly WaitingMessage[],
  sender: MessageSender,
): ThreadEntry[] {
  const landed = new Set(server.flatMap((m) => (m.writeId ? [m.writeId] : [])));
  const kept: ThreadEntry[] = [...server].sort(byTime).map((m) => ({ ...m, waiting: false }));
  const local: ThreadEntry[] = waiting
    .filter((w) => !landed.has(w.id))
    .map((w) => ({
      id: w.id,
      sender,
      body: w.body,
      createdAt: w.sentAt,
      readAt: null,
      writeId: w.id,
      replyTo: null,
      waiting: true,
    }));
  // Waiting ones stay after the server's, in the order they were written: the server stamps its
  // own time when they land, which is later than anything it already has.
  return [...kept, ...local];
}

/** The messages from `from` that their reader hasn't read yet. */
export const unreadFrom = (messages: readonly Message[], from: MessageSender): Message[] =>
  messages.filter((m) => m.sender === from && m.readAt === null);

/** When the latest unread message from `from` was written, if there is one. */
export function latestUnread(messages: readonly Message[], from: MessageSender): string | null {
  let latest: Message | null = null;
  for (const m of unreadFrom(messages, from)) if (!latest || byTime(latest, m) < 0) latest = m;
  return latest?.createdAt ?? null;
}

/** The thread once the reader has read everything from `from` written up to `upTo`, at `at`. */
export function markedRead(
  messages: readonly Message[],
  from: MessageSender,
  upTo: string,
  at: string,
): Message[] {
  const until = Date.parse(upTo);
  return messages.map((m) =>
    m.sender === from && m.readAt === null && Date.parse(m.createdAt) <= until ? { ...m, readAt: at } : m,
  );
}

/** The thread in days (the reader's own zone), oldest first, for a date above each day. */
export function byDay<T extends Message>(
  entries: readonly T[],
  timeZone: string,
): { day: LocalDate; entries: T[] }[] {
  const days: { day: LocalDate; entries: T[] }[] = [];
  for (const e of entries) {
    const day = localDateIn(new Date(e.createdAt), timeZone);
    const last = days.at(-1);
    if (last?.day === day) last.entries.push(e);
    else days.push({ day, entries: [e] });
  }
  return days;
}

/** A row of `public.messages` as the screens select it. */
export interface MessageRow {
  id: string;
  sender: MessageSender;
  body: string;
  created_at: string;
  read_at: string | null;
  client_generated_id?: string | null;
  reply_to_voice_note?: number | null;
  reply_to_reflection?: number | null;
}

/** A row as a message; null for a row that isn't one (a sender the app doesn't know). */
export function messageFromRow(r: MessageRow): Message | null {
  const sender: string = r.sender;
  if (sender !== 'coach' && sender !== 'client') return null;
  const replyTo: ReplyTarget | null =
    typeof r.reply_to_voice_note === 'number'
      ? { kind: 'voice', id: r.reply_to_voice_note }
      : typeof r.reply_to_reflection === 'number'
        ? { kind: 'reflection', id: r.reply_to_reflection }
        : null;
  return {
    id: r.id,
    sender: r.sender,
    body: r.body,
    createdAt: r.created_at,
    readAt: r.read_at,
    writeId: r.client_generated_id ?? null,
    replyTo,
  };
}
