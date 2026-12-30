// Message pushes (DECISIONS 2026-12-30): the other side of a thread hears of a new message by push,
// sent from the session-reminders run every 15 minutes. Postgres decides who is due and logs each
// message before it goes out (public.claim_message_pushes: unread, the last day, an open thread; the
// client with Gentle reminders on, the coach on any device they saved), so overlapping or retried runs
// never push one twice; a push that fails is not retried. The push never carries what the message
// says, only who it is from and how many: a lock screen and the push service see no more. A device
// the push service says is gone (404/410) is deleted. Logs counts only.
import { firstName } from './invite_email.ts';
import { type Device, pool, type Sent, timeout } from './send_reminders.ts';
import { buildPushPayload } from './webpush.ts';

export type Locale = 'en' | 'es';

export interface MessagePushDue {
  /** The person told: the client for the coach's messages, the coach for the client's. */
  user_id: string;
  role: 'client' | 'coach';
  locale: Locale;
  coach_id: string;
  client_id: string;
  /** Who wrote them (named only in the coach's push). */
  from_name: string;
  /** How many unread messages this push is about. */
  messages: number;
  /** When the latest of them was written. */
  latest_at: string;
  devices: Device[];
}

export interface MessageDeps {
  claim(max: number): Promise<MessagePushDue[]>;
  send(device: Device, payload: string, ttl: number): Promise<Sent>;
  forget(ids: string[]): Promise<void>;
  noteSuccess(ids: string[]): Promise<void>;
  now(): number;
}

/** Messages claimed a call (each person and thread is one row, of up to this many messages). */
export const BATCH = 100;
export const PUSH_CONCURRENCY = 8;
export const BUDGET_MS = 15_000;
export const HARD_LIMIT_MS = 45_000;
export const SEND_TIMEOUT_MS = 8_000;
/** A message's push lives a day at the push service at most, as the claim looks back a day. */
export const MAX_TTL_S = 86_400;

/**
 * The push: from whom and how many, never the words. The client's comes from "your coach", never
 * the coach by name (DECISIONS 2026-12-25); the coach's names the client (first name). The client's
 * opens their messages, the coach's that client's thread. Tagged per thread, so a newer push
 * replaces the older one.
 */
export function messagePayload(due: MessagePushDue, appUrl: string): string {
  const es = due.locale === 'es';
  const name = due.role === 'coach' ? firstName(due.from_name) : '';
  const title =
    due.role === 'client'
      ? es
        ? 'Mensaje de tu coach'
        : 'Message from your coach'
      : name
        ? es
          ? `Mensaje de ${name}`
          : `Message from ${name}`
        : es
          ? 'Mensaje nuevo'
          : 'New message';
  const n = Math.max(1, due.messages);
  const body =
    n === 1
      ? es
        ? 'Toca para leerlo.'
        : 'Tap to read it.'
      : es
        ? `${n} mensajes nuevos. Toca para leerlos.`
        : `${n} new messages. Tap to read them.`;
  const base = appUrl.replace(/\/+$/, '');
  return buildPushPayload({
    title,
    body,
    url:
      due.role === 'client' ? `${base}/sessions/messages` : `${base}/coach/clients/${due.client_id}/messages`,
    lang: es ? 'es' : 'en',
    tag: `message-${due.role === 'client' ? due.coach_id : due.client_id}`,
  });
}

export interface MessageRunResult {
  claimed: number;
  sent: number;
  gone: number;
  failed: number;
  expired: number;
  more: boolean;
}

/** Claims the message pushes due and sends them, batch by batch, until none are left or the time is spent. */
export async function sendMessagePushes(
  deps: MessageDeps,
  appUrl: string,
  sendTimeoutMs = SEND_TIMEOUT_MS,
): Promise<MessageRunResult> {
  const started = deps.now();
  const result: MessageRunResult = { claimed: 0, sent: 0, gone: 0, failed: 0, expired: 0, more: false };
  for (;;) {
    const due = await deps.claim(BATCH);
    result.claimed += due.length;
    const nowMs = deps.now();
    const pushes: { device: Device; payload: string; ttl: number }[] = [];
    for (const d of due) {
      // A day after the latest message, it is no news.
      const ttl = Math.min(MAX_TTL_S, Math.floor(MAX_TTL_S - (nowMs - Date.parse(d.latest_at)) / 1000));
      if (!(ttl > 0)) {
        result.expired += d.devices.length;
        continue;
      }
      try {
        const payload = messagePayload(d, appUrl);
        for (const device of d.devices) pushes.push({ device, payload, ttl });
      } catch {
        result.failed += d.devices.length;
      }
    }
    const gone: string[] = [];
    const ok: string[] = [];
    await pool(pushes, PUSH_CONCURRENCY, async ({ device, payload, ttl }) => {
      if (deps.now() - started >= HARD_LIMIT_MS) {
        result.failed++;
        return;
      }
      try {
        const r = await timeout(deps.send(device, payload, ttl), sendTimeoutMs);
        if (r.ok) ok.push(device.id);
        else if (r.gone) gone.push(device.id);
        else result.failed++;
      } catch {
        result.failed++;
      }
    });
    if (gone.length) await deps.forget(gone);
    if (ok.length) await deps.noteSuccess(ok);
    result.sent += ok.length;
    result.gone += gone.length;
    if (due.length === 0) return result;
    if (deps.now() - started >= BUDGET_MS) return { ...result, more: true };
  }
}

const isDevice = (d: unknown): d is Device => {
  const x = d as Record<string, unknown> | null;
  return (
    x !== null &&
    typeof x === 'object' &&
    typeof x.id === 'string' &&
    typeof x.endpoint === 'string' &&
    typeof x.p256dh === 'string' &&
    typeof x.auth === 'string'
  );
};

/** The claim's rows, keeping only what can be read; also how many couldn't be. */
export function parseMessagePushes(rows: unknown[]): { rows: MessagePushDue[]; unreadable: number } {
  const out: MessagePushDue[] = [];
  for (const raw of rows) {
    const r = raw as Record<string, unknown> | null;
    if (
      r !== null &&
      typeof r === 'object' &&
      typeof r.user_id === 'string' &&
      (r.role === 'client' || r.role === 'coach') &&
      typeof r.coach_id === 'string' &&
      typeof r.client_id === 'string' &&
      typeof r.messages === 'number' &&
      typeof r.latest_at === 'string'
    ) {
      out.push({
        user_id: r.user_id,
        role: r.role,
        locale: r.locale === 'es' ? 'es' : 'en',
        coach_id: r.coach_id,
        client_id: r.client_id,
        from_name: typeof r.from_name === 'string' ? r.from_name : '',
        messages: r.messages,
        latest_at: r.latest_at,
        devices: Array.isArray(r.devices) ? r.devices.filter(isDevice) : [],
      });
    }
  }
  return { rows: out, unreadable: rows.length - out.length };
}
