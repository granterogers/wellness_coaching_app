// send-reminders (brief §9): the daily reminder and the weekly reflection reminder. Called every 15
// minutes by pg_cron (app.call_send_reminders) with the shared secret in `x-cron-secret`; no user is
// involved. Postgres decides who is due and logs each reminder before it goes out
// (public.claim_reminders), so overlapping or retried runs never send one twice; a push that fails
// is not retried (at most once, never twice). A device the push service says is gone (404/410) is
// deleted; a success is noted. Logs counts only: never a name, endpoint or language.
import { buildPushPayload } from './webpush.ts';
import { MIN_SECRET_LENGTH, secretMatches } from './purge_voice_notes.ts';

export type Kind = 'daily' | 'reflection';
export type Locale = 'en' | 'es';

export interface Device {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface Due {
  user_id: string;
  kind: Kind;
  local_date: string;
  locale: Locale;
  left_count: number;
  /** When it stops being true (the client's midnight for "today", the end of Sunday). */
  expires_at: string;
  devices: Device[];
}

export interface Sent {
  ok: boolean;
  gone: boolean;
}

export interface ReminderDeps {
  claim(atIso: string, max: number): Promise<Due[]>;
  /** `ttl`: seconds the push service may hold it for a device that is offline. */
  send(device: Device, payload: string, ttl: number): Promise<Sent>;
  forget(ids: string[]): Promise<void>;
  noteSuccess(ids: string[]): Promise<void>;
  now(): number;
}

/**
 * Reminders claimed a call. Small, so each batch's crypto (one key agreement per device) stays well
 * inside an Edge Function's CPU time; the loop claims again until none are left. PostgREST's
 * max_rows must stay at or above it (Supabase's default is 1000).
 */
export const BATCH = 50;
/** Pushes in flight at once. */
export const CONCURRENCY = 8;
export const BUDGET_MS = 20_000;
/** One push gets this long; a slow push service can't hold up the run (that reminder is lost, not resent). */
export const SEND_TIMEOUT_MS = 8_000;

export async function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('push timeout')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const COPY: Record<Locale, { daily: (n: number) => [string, string]; reflection: [string, string] }> = {
  en: {
    daily: (n) => [
      'A gentle reminder',
      n === 1
        ? 'Your practice for today is waiting, whenever suits you.'
        : `Your ${n} practices for today are waiting, whenever suits you.`,
    ],
    reflection: ['Your week', 'A few quiet minutes to look back on your week?'],
  },
  es: {
    daily: (n) => [
      'Un recordatorio amable',
      n === 1
        ? 'Tu práctica de hoy te espera, cuando te venga bien.'
        : `Tus ${n} prácticas de hoy te esperan, cuando te venga bien.`,
    ],
    reflection: ['Tu semana', '¿Unos minutos tranquilos para repasar tu semana?'],
  },
};

/** The push for one reminder, in the person's language, opening Today or Week. */
export function reminderPayload(
  due: Pick<Due, 'kind' | 'local_date' | 'locale' | 'left_count'>,
  appUrl: string,
): string {
  const copy = COPY[due.locale] ?? COPY.en;
  const lang: Locale = due.locale === 'es' ? 'es' : 'en';
  const [title, body] = due.kind === 'daily' ? copy.daily(due.left_count) : copy.reflection;
  const base = appUrl.replace(/\/+$/, '');
  return buildPushPayload({
    title,
    body,
    url: `${base}${due.kind === 'daily' ? '/today' : '/week'}`,
    lang,
    tag: `${due.kind}-${due.local_date}`,
    ...(due.kind === 'daily' ? { badgeCount: due.left_count } : {}),
  });
}

/** Runs `task` over `items`, at most `limit` at a time. */
export async function pool<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await task(items[next++] as T);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export interface RunResult {
  claimed: number;
  sent: number;
  gone: number;
  failed: number;
  /** Devices of reminders already past their expiry when their turn came: not sent. */
  expired: number;
  more: boolean;
}

/** Claims what's due and sends it, batch by batch, until none are left or the time is spent. */
export async function sendDue(
  deps: ReminderDeps,
  appUrl: string,
  sendTimeoutMs = SEND_TIMEOUT_MS,
): Promise<RunResult> {
  const started = deps.now();
  const at = new Date(started).toISOString();
  const result: RunResult = { claimed: 0, sent: 0, gone: 0, failed: 0, expired: 0, more: false };
  for (;;) {
    const due = await deps.claim(at, BATCH);
    result.claimed += due.length;
    const nowMs = deps.now();
    const jobs = due.flatMap((d) => {
      const ttl = Math.floor((Date.parse(d.expires_at) - nowMs) / 1000);
      if (!(ttl > 0)) {
        result.expired += d.devices.length;
        return [];
      }
      let payload: string;
      try {
        payload = reminderPayload(d, appUrl);
      } catch {
        result.failed += d.devices.length;
        return [];
      }
      return d.devices.map((device) => ({ device, payload, ttl }));
    });
    const gone: string[] = [];
    const ok: string[] = [];
    await pool(jobs, CONCURRENCY, async ({ device, payload, ttl }) => {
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
    // Until a claim finds nothing (not just a short batch: a run overlapping this one may have taken
    // part of it, and more can remain), or the time is spent.
    if (due.length === 0) return result;
    if (deps.now() - started >= BUDGET_MS) return { ...result, more: true };
  }
}

/**
 * The app's address from APP_URL, normalised (no spaces, no trailing slash), or null unless it is a
 * valid https address: a bad one leaves the function unconfigured rather than sending broken links.
 */
export function appUrlFrom(raw: string | undefined): string | null {
  try {
    const u = new URL((raw || 'https://app.grantrogerswellness.com').trim());
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null;
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

/** The request handler: the shared secret, then one run. Answers and logs counts only. */
export async function handleReminders(
  req: Request,
  { secret, appUrl, deps }: { secret: string; appUrl: string; deps: ReminderDeps | null },
): Promise<Response> {
  if (secret.length < MIN_SECRET_LENGTH || deps === null) return reply(503, { error: 'not_configured' });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  if (!secretMatches(req.headers.get('x-cron-secret'), secret)) return reply(401, { error: 'unauthorised' });
  try {
    const result = await sendDue(deps, appUrl);
    if (result.claimed > 0) {
      console.log(
        `send-reminders: ${result.claimed} reminders; devices sent ${result.sent}, gone ${result.gone}, ` +
          `failed ${result.failed}, expired ${result.expired}`,
      );
    }
    return reply(200, result);
  } catch (e) {
    // Only this file's own messages (a step and a status); anything else by name: a fetch error's
    // message carries the request's address.
    const own = e instanceof Error && /^(claim|forget|note) \d{3}$/.test(e.message);
    console.error(`send-reminders: ${own ? e.message : e instanceof Error ? e.name : 'error'}`);
    return reply(500, { error: 'try_again' });
  }
}
