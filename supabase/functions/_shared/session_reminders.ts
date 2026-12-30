// session-reminders (brief §9): a session's reminders, 24 hours and 1 hour before. Called every 15
// minutes by pg_cron (app.call_session_reminders) with the shared secret in `x-cron-secret`. Postgres
// decides who is due and logs each reminder before it goes out (public.claim_session_reminders), so
// overlapping or retried runs never send one twice; a push or email that fails is not retried (at
// most once, never twice). The client gets an email (and a push, with Gentle reminders on), the coach a
// push. A device the push service says is gone (404/410) is deleted. Logs counts only: never a name,
// address, endpoint or time.
import { COLOURS, escapeHtml, firstName } from './invite_email.ts';
import type { OutgoingEmail } from './invite.ts';
import { MIN_SECRET_LENGTH, secretMatches } from './purge_voice_notes.ts';
import { type MessageDeps, sendMessagePushes } from './message_pushes.ts';
import { appUrlFrom, type Device, pool, type Sent, timeout } from './send_reminders.ts';
import { buildPushPayload } from './webpush.ts';

export type Kind = 'session_24h' | 'session_1h';
export type Locale = 'en' | 'es';

export interface SessionDue {
  user_id: string;
  kind: Kind;
  session_id: string;
  role: 'client' | 'coach';
  locale: Locale;
  timezone: string;
  starts_at: string;
  meeting_url: string | null;
  /** The person reminded. */
  name: string;
  /** Who the session is with: the coach for a client, the client for the coach. */
  with_name: string;
  /** The client's sign-in address; null for the coach. */
  email: string | null;
  devices: Device[];
}

export interface SessionDeps {
  claim(atIso: string, max: number): Promise<SessionDue[]>;
  send(device: Device, payload: string, ttl: number): Promise<Sent>;
  sendEmail(email: OutgoingEmail): Promise<boolean>;
  forget(ids: string[]): Promise<void>;
  noteSuccess(ids: string[]): Promise<void>;
  now(): number;
}

/** Reminders claimed a call: small, so a batch's pushes and emails usually finish inside the budget. */
export const BATCH = 20;
export const PUSH_CONCURRENCY = 8;
/** Resend allows 10 requests a second (DECISIONS); two at a time stays well under it. */
export const EMAIL_CONCURRENCY = 2;
export const BUDGET_MS = 20_000;
/**
 * No send starts this long after the run began: a slow push service or Resend can't hold a batch
 * past the Edge Function's wall-clock limit (150 s on Free); what is left counts as failed (claimed
 * reminders are never resent).
 */
export const HARD_LIMIT_MS = 60_000;
export const SEND_TIMEOUT_MS = 8_000;

const LOCALES: Record<Locale, string> = { en: 'en-GB', es: 'es-ES' };

/** The calendar date (YYYY-MM-DD) of an instant in a zone. */
function dateIn(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms);
}

/**
 * When the session is, in the person's zone and language: "tomorrow" or "today" when it is, the
 * weekday and date otherwise (a 24-hour reminder across a clock change can fall two days before), and
 * the time.
 */
export function when(
  startsAt: string,
  nowMs: number,
  timeZone: string,
  locale: Locale,
): { day: string; time: string; zone: string } {
  const start = Date.parse(startsAt);
  const lang = LOCALES[locale];
  const time = new Intl.DateTimeFormat(lang, { timeZone, hour: '2-digit', minute: '2-digit' }).format(start);
  const zone =
    new Intl.DateTimeFormat(lang, { timeZone, timeZoneName: 'short' })
      .formatToParts(start)
      .find((p) => p.type === 'timeZoneName')?.value ?? '';
  const startDay = dateIn(start, timeZone);
  const today = dateIn(nowMs, timeZone);
  const tomorrow = dateIn(Date.parse(`${today}T12:00:00Z`) + 86_400_000, 'UTC');
  let day: string;
  if (startDay === today) day = locale === 'es' ? 'hoy' : 'today';
  else if (startDay === tomorrow) day = locale === 'es' ? 'mañana' : 'tomorrow';
  else {
    const date = new Intl.DateTimeFormat(lang, {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(start);
    day = locale === 'es' ? `el ${date.replace(',', '')}` : `on ${date.replace(',', '')}`;
  }
  return { day, time, zone };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "a las 10:00", but "a la 01:00" (la una). */
export const aLas = (time: string) => (time.startsWith('01:') ? `a la ${time}` : `a las ${time}`);

/**
 * How soon a session starting at `startsAt` is: "in about an hour" from 45 minutes, otherwise the
 * minutes (a session booked late, or a late run).
 */
export function soonness(startsAt: string, nowMs: number, locale: Locale): string {
  const minutes = Math.max(1, Math.round((Date.parse(startsAt) - nowMs) / 60_000));
  if (minutes >= 45) return locale === 'es' ? 'dentro de una hora' : 'in about an hour';
  if (locale === 'es') return minutes === 1 ? 'dentro de 1 minuto' : `dentro de ${minutes} minutos`;
  return minutes === 1 ? 'in 1 minute' : `in ${minutes} minutes`;
}

/**
 * The push: the client's opens Sessions, the coach's the roster. Tagged per session and kind, so the
 * hour's reminder alerts again rather than quietly replacing the day's.
 */
export function sessionPayload(due: SessionDue, nowMs: number, appUrl: string): string {
  const es = due.locale === 'es';
  const { day, time } = when(due.starts_at, nowMs, due.timezone, due.locale);
  const withWhom = due.role === 'client' ? firstName(due.with_name) : due.with_name;
  const title =
    due.role === 'client'
      ? es
        ? 'Tu sesión'
        : 'Your session'
      : es
        ? `Sesión con ${withWhom}`
        : `Session with ${withWhom}`;
  const at =
    due.kind === 'session_1h'
      ? `${capital(soonness(due.starts_at, nowMs, due.locale))}, ${es ? aLas(time) : `at ${time}`}`
      : es
        ? `${capital(day)} ${aLas(time)}`
        : `${capital(day)} at ${time}`;
  const body =
    due.role === 'client' ? (es ? `${at}, con ${withWhom}.` : `${at}, with ${withWhom}.`) : `${at}.`;
  const base = appUrl.replace(/\/+$/, '');
  return buildPushPayload({
    title,
    body,
    url: `${base}${due.role === 'client' ? '/sessions' : '/coach'}`,
    lang: es ? 'es' : 'en',
    tag: `session-${due.session_id}-${due.kind === 'session_1h' ? '1h' : '24h'}`,
  });
}

/** A meeting link only if it is a plain https address (as the sessions table requires). */
const safeUrl = (u: string | null) => (u && /^https:\/\/[!-~]+$/.test(u) ? u : null);

/** The client's email, in their language, with the time in their own zone. */
export function sessionEmail(due: SessionDue, nowMs: number, appUrl: string): OutgoingEmail | null {
  if (!due.email || due.role !== 'client') return null;
  const es = due.locale === 'es';
  const { day, time, zone } = when(due.starts_at, nowMs, due.timezone, due.locale);
  const coach = firstName(due.with_name);
  const soon = due.kind === 'session_1h';
  const subject = soon
    ? es
      ? `Tu sesión empieza ${aLas(time)}`
      : `Your session starts at ${time}`
    : es
      ? `Tu sesión ${day === 'mañana' || day === 'hoy' ? `de ${day}` : day} ${aLas(time)}`
      : `Your session ${day} at ${time}`;
  const greeting = es ? `Hola, ${firstName(due.name)}:` : `Hi ${firstName(due.name)},`;
  const inWhile = soonness(due.starts_at, nowMs, due.locale);
  const intro = soon
    ? es
      ? `Tu sesión con ${coach} empieza ${inWhile}, ${aLas(time)} (${zone}).`
      : `Your session with ${coach} starts ${inWhile}, at ${time} (${zone}).`
    : es
      ? `Un recordatorio de tu sesión con ${coach}: ${day} ${aLas(time)} (${zone}).`
      : `A reminder of your session with ${coach}: ${day.replace(/^on /, '')} at ${time} (${zone}).`;
  const meeting = safeUrl(due.meeting_url);
  const joinLabel = es ? 'Unirte a la sesión' : 'Join the session';
  const base = appUrl.replace(/\/+$/, '');
  const sessions = `${base}/sessions`;
  const appLine = es ? 'Tus sesiones están también en la app:' : 'Your sessions are in the app too:';
  const change = es
    ? `Si no puedes asistir, avísale a ${coach}.`
    : `If you can’t make it, let ${coach} know.`;
  const text = [
    greeting,
    '',
    intro,
    ...(meeting ? ['', `${joinLabel}: ${meeting}`] : []),
    '',
    `${appLine} ${sessions}`,
    change,
    '',
    'Grant Rogers Wellness',
  ].join('\n');
  const p = (body: string, colour = COLOURS.ink) =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:${colour}">${body}</p>`;
  const link = (href: string, label: string) =>
    `<a href="${escapeHtml(href)}" style="color:${COLOURS.accent}">${escapeHtml(label)}</a>`;
  const html = `<!doctype html>
<html lang="${es ? 'es' : 'en'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:${COLOURS.bg}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOURS.bg}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:${COLOURS.surface};border:1px solid ${COLOURS.rule};border-radius:12px">
<tr><td style="padding:32px 28px;font-family:'Hanken Grotesk',Helvetica,Arial,sans-serif">
<p style="margin:0 0 24px;font-family:Newsreader,Georgia,serif;font-size:20px;line-height:28px;color:${COLOURS.accent}">Grant Rogers Wellness</p>
${p(escapeHtml(greeting))}
${p(escapeHtml(intro))}
${meeting ? p(link(meeting, joinLabel)) : ''}
${p(`${escapeHtml(appLine)} ${link(sessions, sessions)}`)}
${p(escapeHtml(change), COLOURS.muted)}
</td></tr></table>
</td></tr></table>
</body>
</html>`;
  return {
    to: due.email,
    subject,
    text,
    html,
    // Resend keeps a key for 24 hours: the same reminder, retried, is sent once; a session moved in
    // place (reminders re-armed) has a new start, so a new key.
    idempotencyKey: `session/${due.session_id}/${due.kind}/${due.user_id}/${Date.parse(due.starts_at)}`,
  };
}

export interface SessionRunResult {
  claimed: number;
  sent: number;
  gone: number;
  failed: number;
  emailed: number;
  emailFailed: number;
  expired: number;
  more: boolean;
}

/** Claims what's due and sends it, batch by batch, until none are left or the time is spent. */
export async function sendSessionReminders(
  deps: SessionDeps,
  appUrl: string,
  sendTimeoutMs = SEND_TIMEOUT_MS,
): Promise<SessionRunResult> {
  const started = deps.now();
  const at = new Date(started).toISOString();
  const result: SessionRunResult = {
    claimed: 0,
    sent: 0,
    gone: 0,
    failed: 0,
    emailed: 0,
    emailFailed: 0,
    expired: 0,
    more: false,
  };
  for (;;) {
    const due = await deps.claim(at, BATCH);
    result.claimed += due.length;
    const nowMs = deps.now();
    const pushes: { device: Device; payload: string; ttl: number }[] = [];
    const emails: OutgoingEmail[] = [];
    for (const d of due) {
      // Past its start, a reminder is no use: neither push nor email.
      const ttl = Math.floor((Date.parse(d.starts_at) - nowMs) / 1000);
      if (!(ttl > 0)) {
        result.expired += d.devices.length + (d.email ? 1 : 0);
        continue;
      }
      try {
        const payload = sessionPayload(d, nowMs, appUrl);
        for (const device of d.devices) pushes.push({ device, payload, ttl });
      } catch {
        result.failed += d.devices.length;
      }
      try {
        const email = sessionEmail(d, nowMs, appUrl);
        if (email) emails.push(email);
      } catch {
        result.emailFailed++;
      }
    }
    const gone: string[] = [];
    const ok: string[] = [];
    await Promise.all([
      pool(pushes, PUSH_CONCURRENCY, async ({ device, payload, ttl }) => {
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
      }),
      pool(emails, EMAIL_CONCURRENCY, async (email) => {
        if (deps.now() - started >= HARD_LIMIT_MS) {
          result.emailFailed++;
          return;
        }
        try {
          if (await timeout(deps.sendEmail(email), sendTimeoutMs * 2)) result.emailed++;
          else result.emailFailed++;
        } catch {
          result.emailFailed++;
        }
      }),
    ]);
    if (gone.length) await deps.forget(gone);
    if (ok.length) await deps.noteSuccess(ok);
    result.sent += ok.length;
    result.gone += gone.length;
    if (due.length === 0) return result;
    if (deps.now() - started >= BUDGET_MS) return { ...result, more: true };
  }
}

/**
 * The app's address: https, as send-reminders requires; on a local Supabase stack only, also the
 * local preview (http://localhost or 127.0.0.1), so the integration tests can run the function.
 */
export function sessionAppUrl(raw: string | undefined, local: boolean): string | null {
  const https = appUrlFrom(raw);
  if (https || !local) return https;
  try {
    const u = new URL((raw ?? '').trim());
    return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) ? u.origin : null;
  } catch {
    return null;
  }
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

/**
 * The request handler: the shared secret, then one run (and, given `messages`, the message pushes
 * after it: DECISIONS 2026-12-30). Answers and logs counts only.
 */
export async function handleSessionReminders(
  req: Request,
  {
    secret,
    appUrl,
    deps,
    messages,
  }: { secret: string; appUrl: string; deps: SessionDeps | null; messages?: MessageDeps },
): Promise<Response> {
  if (secret.length < MIN_SECRET_LENGTH || deps === null) return reply(503, { error: 'not_configured' });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  if (!secretMatches(req.headers.get('x-cron-secret'), secret)) return reply(401, { error: 'unauthorised' });
  try {
    const r = await sendSessionReminders(deps, appUrl);
    if (r.claimed > 0) {
      console.log(
        `session-reminders: ${r.claimed} reminders; devices sent ${r.sent}, gone ${r.gone}, failed ${r.failed}; ` +
          `emails sent ${r.emailed}, failed ${r.emailFailed}; expired ${r.expired}`,
      );
    }
    if (!messages) return reply(200, r);
    const m = await sendMessagePushes(messages, appUrl);
    if (m.claimed > 0) {
      console.log(
        `session-reminders: ${m.claimed} message pushes; devices sent ${m.sent}, gone ${m.gone}, ` +
          `failed ${m.failed}; expired ${m.expired}`,
      );
    }
    return reply(200, { ...r, messages: m });
  } catch (e) {
    const own = e instanceof Error && /^(claim|claim messages|forget|note) \d{3}$/.test(e.message);
    console.error(`session-reminders: ${own ? e.message : e instanceof Error ? e.name : 'error'}`);
    return reply(500, { error: 'try_again' });
  }
}
