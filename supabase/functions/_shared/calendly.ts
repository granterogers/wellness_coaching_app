// Calendly (brief §11): the webhook's signature check, what a booking looks like to Postgres, and
// the 30-minute sync. Postgres decides what a booking does (public.calendly_apply: only the coach's
// own event type, idempotent and order-free); this file only reads Calendly and passes bookings on.
// Logs carry counts, steps and statuses only: never a name, email, link or URI.
import { MIN_SECRET_LENGTH, secretMatches } from './purge_voice_notes.ts';

export const API = 'https://api.calendly.com';
/** A delivery signed longer ago (or further ahead) than this is refused: a replay. */
export const SIGNATURE_TOLERANCE_S = 300;
/** Calendly's deliveries are a few KB; anything far larger isn't one. */
export const MAX_BODY_BYTES = 256 * 1024;
/** Calendly requests per sync run: under the Free plan's 50 a minute, whatever the plan. */
export const MAX_REQUESTS = 45;
export const SYNC_BUDGET_MS = 60_000;
export const SYNC_DAYS = 60;
export const EVENTS = ['invitee.created', 'invitee.canceled'] as const;
/**
 * What Calendly tells the invitee when the app cancels a booking: both languages, no client data, and
 * neutral, as it also reaches someone who deleted their own account.
 */
export const CANCEL_REASON = 'Cancelled in the coaching app. / Cancelada en la app.';
/** At most this many cancellations a run, so the bookings themselves always get their turn. */
export const MAX_CANCELS = 10;

const EVENT_URI = /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9_-]{1,100}$/;
const SUBSCRIPTION_URI = /^https:\/\/api\.calendly\.com\/webhook_subscriptions\/[A-Za-z0-9_-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Constant-time comparison of two strings of the same alphabet (hex digests). */
function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * `Calendly-Webhook-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>." + raw body>`, keyed
 * with the signing key the sync gave Calendly. Any v1 may match (a key change sends two).
 */
export async function verifySignature(
  header: string | null,
  raw: string,
  key: string,
  nowS: number,
): Promise<boolean> {
  if (!header || key.length < MIN_SECRET_LENGTH) return false;
  let t = '';
  const sigs: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2);
    if (k === 't' && v) t = v;
    else if (k === 'v1' && v && /^[0-9a-f]{64}$/.test(v)) sigs.push(v);
  }
  if (!/^\d{1,12}$/.test(t) || sigs.length === 0) return false;
  if (Math.abs(nowS - Number(t)) > SIGNATURE_TOLERANCE_S) return false;
  const hmac = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const expected = hex(await crypto.subtle.sign('HMAC', hmac, new TextEncoder().encode(`${t}.${raw}`)));
  return sigs.reduce((ok, s) => same(s, expected) || ok, false);
}

/** One booking as public.calendly_apply reads it. */
export interface Booking {
  invitee_uri: string | null;
  event_uri: string | null;
  event_type_uri: string | null;
  email: string | null;
  name: string | null;
  utm_content: string | null;
  status: string | null;
  rescheduled: boolean;
  old_invitee: string | null;
  new_invitee: string | null;
  start_time: string | null;
  end_time: string | null;
  join_url: string | null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** An invitee and its scheduled event (from a webhook's payload, or the sync's two lists). */
export function toBooking(invitee: unknown, event: unknown): Booking {
  const i = obj(invitee);
  const e = obj(event);
  return {
    invitee_uri: str(i.uri),
    event_uri: str(e.uri) ?? str(i.event),
    event_type_uri: str(e.event_type),
    email: str(i.email),
    name: str(i.name),
    utm_content: str(obj(i.tracking).utm_content),
    status: str(i.status),
    rescheduled: i.rescheduled === true,
    old_invitee: str(i.old_invitee),
    new_invitee: str(i.new_invitee),
    start_time: str(e.start_time),
    end_time: str(e.end_time),
    join_url: str(obj(e.location).join_url),
  };
}

export type Apply = (booking: Booking) => Promise<string>;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

/** Only this file's own messages (a step and a status); anything else by name. */
function logFailure(fn: string, e: unknown) {
  const own =
    e instanceof Error && /^(apply|start|event types|set event type|calendly) \d{3}$/.test(e.message);
  console.error(`${fn}: ${own ? e.message : e instanceof Error ? e.name : 'error'}`);
}

/** The body as text, or null when it is (or says it is) over `max` bytes: read no further than that. */
export async function readCapped(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > max) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return new TextDecoder().decode(all);
}

/**
 * The webhook: the signature over the raw body, then the booking to Postgres. Answers 2xx for
 * anything signed (Calendly disables a subscription after a day of failures), 500 only when
 * Postgres couldn't be reached, so Calendly sends it again.
 */
export async function handleWebhook(
  req: Request,
  { signingKey, apply, nowS }: { signingKey: string; apply: Apply | null; nowS: () => number },
): Promise<Response> {
  if (signingKey.length < MIN_SECRET_LENGTH || apply === null) return reply(503, { error: 'not_configured' });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  const raw = await readCapped(req, MAX_BODY_BYTES);
  if (raw === null) return reply(413, { error: 'too_large' });
  if (!(await verifySignature(req.headers.get('calendly-webhook-signature'), raw, signingKey, nowS()))) {
    return reply(401, { error: 'unauthorised' });
  }
  let delivery: Json;
  try {
    delivery = obj(JSON.parse(raw));
  } catch {
    return reply(200, { outcome: 'invalid' });
  }
  if (!EVENTS.includes(delivery.event as (typeof EVENTS)[number])) return reply(200, { outcome: 'ignored' });
  const payload = obj(delivery.payload);
  try {
    return reply(200, { outcome: await apply(toBooking(payload, payload.scheduled_event)) });
  } catch (e) {
    logFailure('calendly-webhook', e);
    return reply(500, { error: 'try_again' });
  }
}

/** What Postgres has of one Calendly event still to come. */
export interface Known {
  status: string;
  starts_at: string;
  ends_at: string;
  meeting_url: string | null;
}

/** The token owner's link, its event type once resolved, and their Calendly sessions by event. */
export interface LinkRow {
  booking_url: string;
  event_type_uri: string | null;
  known: Record<string, Known>;
  /** Events of sessions still to come that the app cancelled (coaching ended, an invite withdrawn or deleted). */
  cancel?: string[];
}

export interface CalendlyResponse {
  status: number;
  body: unknown;
}

export interface SyncDeps {
  /** A Calendly API request (only ever to API), with the coach's token. */
  calendly(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown): Promise<CalendlyResponse>;
  start(coach: string): Promise<LinkRow | null>;
  setEventType(coach: string, eventTypeUri: string): Promise<void>;
  apply: Apply;
  now(): number;
}

export interface SyncResult {
  requests: number;
  linked: number;
  hook: 'ok' | 'created' | 'failed' | 'skipped';
  events: number;
  /** Events Postgres already has as Calendly shows them: their invitees aren't asked for. */
  unchanged: number;
  /** Events the app had cancelled, cancelled in Calendly this run (and failures doing so). */
  cancelled: number;
  cancelFailed: number;
  outcomes: Record<string, number>;
  more: boolean;
}

/** A booking link compared as Calendly shows it: host and path, any case, no trailing slash. */
export function sameLink(a: string, b: string): boolean {
  const norm = (s: string) => {
    try {
      const u = new URL(s.trim());
      return `${u.host}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
    } catch {
      return null;
    }
  };
  const x = norm(a);
  return x !== null && x === norm(b);
}

/** True when Postgres already has this event as Calendly lists it (status, times, where to join). */
export function alreadyHas(known: Known | undefined, ev: Json): boolean {
  if (!known) return false;
  const status =
    ev.status === 'active' ? ['scheduled'] : ev.status === 'canceled' ? ['cancelled', 'superseded'] : [];
  const join = str(obj(ev.location).join_url);
  return (
    status.includes(known.status) &&
    Date.parse(known.starts_at) === Date.parse(str(ev.start_time) ?? '') &&
    Date.parse(known.ends_at) === Date.parse(str(ev.end_time) ?? '') &&
    (known.meeting_url ?? null) === (join && /^https:\/\/\S+$/.test(join) ? join : null)
  );
}

class Spent extends Error {}

/**
 * The sync, for the coach who owns the token: resolve their link to one of the token's secret event
 * types; keep the webhook subscription alive (Calendly disables one after a day of failed
 * deliveries; a disabled one is deleted and made again with our signing key, which Calendly never
 * shows back) without letting a failure there stop the bookings; and apply every booking of their
 * event type in the next 60 days, cancelled ones included, asking for the invitees only of events
 * that are new or changed. At most MAX_REQUESTS calls to Calendly a run.
 */
export async function syncCalendly(
  deps: SyncDeps,
  { coachId, hookUrl, signingKey }: { coachId: string; hookUrl: string; signingKey: string },
): Promise<SyncResult> {
  const started = deps.now();
  const result: SyncResult = {
    requests: 0,
    linked: 0,
    hook: 'skipped',
    events: 0,
    unchanged: 0,
    cancelled: 0,
    cancelFailed: 0,
    outcomes: {},
    more: false,
  };
  const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown): Promise<Json> => {
    if (result.requests >= MAX_REQUESTS || deps.now() - started >= SYNC_BUDGET_MS) throw new Spent();
    result.requests++;
    const res = await deps.calendly(method, url, body);
    if (res.status === 429) throw new Spent();
    if (res.status < 200 || res.status > 299) throw new Error(`calendly ${res.status}`);
    return obj(res.body);
  };
  /** Every page of a list, following next_page_token. */
  const list = async (url: string, each: (item: Json) => Promise<void>) => {
    let next: string | null = url;
    while (next) {
      const page: Json = await call('GET', next);
      for (const item of Array.isArray(page.collection) ? page.collection : []) await each(obj(item));
      const token = str(obj(page.pagination).next_page_token);
      next = token ? `${url}&page_token=${encodeURIComponent(token)}` : null;
    }
  };
  const tally = (outcome: string) => (result.outcomes[outcome] = (result.outcomes[outcome] ?? 0) + 1);

  try {
    const link = await deps.start(coachId);
    if (!link) return result; // the coach hasn't set a link: nothing to sync
    const me = obj((await call('GET', `${API}/users/me`)).resource);
    const user = str(me.uri);
    const org = str(me.current_organization);
    if (!user || !org) throw new Error('calendly 502');
    let type = link.event_type_uri;

    if (!type) {
      await list(`${API}/event_types?user=${encodeURIComponent(user)}&count=100`, async (et) => {
        const uri = str(et.uri);
        const url = str(et.scheduling_url);
        // Only a secret event type (DECISIONS 2026-12-14): a public one, a discovery call, never.
        if (!type && uri && url && et.secret === true && sameLink(link.booking_url, url)) {
          await deps.setEventType(coachId, uri);
          type = uri;
          result.linked++;
        }
      });
    }

    if (signingKey.length >= MIN_SECRET_LENGTH) {
      try {
        let live = false;
        const stale: string[] = [];
        await list(
          `${API}/webhook_subscriptions?organization=${encodeURIComponent(org)}&user=${encodeURIComponent(user)}` +
            '&scope=user&count=100',
          (sub) => {
            if (str(sub.callback_url) === hookUrl) {
              if (sub.state === 'active') live = true;
              else if (SUBSCRIPTION_URI.test(str(sub.uri) ?? '')) stale.push(str(sub.uri) as string);
            }
            return Promise.resolve();
          },
        );
        if (live) result.hook = 'ok';
        else {
          for (const uri of stale) await call('DELETE', uri);
          await call('POST', `${API}/webhook_subscriptions`, {
            url: hookUrl,
            events: EVENTS,
            organization: org,
            user,
            scope: 'user',
            signing_key: signingKey,
          });
          result.hook = 'created';
        }
      } catch (e) {
        if (e instanceof Spent) throw e;
        // The bookings still sync (this is the safety net when webhooks don't work).
        result.hook = 'failed';
        logFailure('sync-calendly (webhook subscription)', e);
      }
    }

    if (type) {
      const from = new Date(started).toISOString();
      const to = new Date(started + SYNC_DAYS * 86_400_000).toISOString();
      const events: Json[] = [];
      const cancel = new Set(link.cancel ?? []);
      const toCancel: string[] = [];
      await list(
        `${API}/scheduled_events?user=${encodeURIComponent(user)}&min_start_time=${from}&max_start_time=${to}` +
          '&sort=start_time:asc&count=100',
        (ev) => {
          if (str(ev.event_type) === type && EVENT_URI.test(str(ev.uri) ?? '')) {
            const uri = str(ev.uri) as string;
            // The app cancelled it and Calendly still has it, as a one-person event with its one
            // invitee: cancel it there. Never an event that can hold anyone else (a group event).
            const count = obj(ev.invitees_counter);
            if (ev.status === 'active' && cancel.has(uri) && count.limit === 1 && count.active === 1)
              toCancel.push(uri);
            else if (alreadyHas(link.known[uri], ev)) result.unchanged++;
            else events.push(ev);
          }
          return Promise.resolve();
        },
      );
      for (const uri of toCancel.slice(0, MAX_CANCELS)) {
        try {
          await call('POST', `${uri}/cancellation`, { reason: CANCEL_REASON });
          result.cancelled++;
        } catch (e) {
          if (e instanceof Spent) throw e;
          // Tried again next run (it is still cancelled in the app and active in Calendly). One
          // failure stops the rest this run: a token without the scope would fail them all.
          result.cancelFailed++;
          logFailure('sync-calendly (cancel)', e);
          break;
        }
      }
      for (const ev of events) {
        await list(`${ev.uri}/invitees?count=100`, async (invitee) => {
          try {
            tally(await deps.apply(toBooking(invitee, ev)));
          } catch (e) {
            // One booking failing (a deadlock retried by the next run) doesn't stop the others.
            tally('error');
            logFailure('sync-calendly', e);
          }
        });
        result.events++;
      }
    }
  } catch (e) {
    if (!(e instanceof Spent)) throw e;
    result.more = true;
  }
  return result;
}

/** The sync's handler: the shared secret, then one run. Answers and logs counts only. */
export async function handleSync(
  req: Request,
  {
    secret,
    deps,
    coachId,
    hookUrl,
    signingKey,
  }: {
    secret: string;
    deps: SyncDeps | null;
    coachId: string;
    hookUrl: string;
    signingKey: string;
  },
): Promise<Response> {
  if (secret.length < MIN_SECRET_LENGTH || deps === null || !UUID.test(coachId)) {
    return reply(503, { error: 'not_configured' });
  }
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  if (!secretMatches(req.headers.get('x-cron-secret'), secret)) return reply(401, { error: 'unauthorised' });
  try {
    const result = await syncCalendly(deps, { coachId, hookUrl, signingKey });
    console.log(
      `sync-calendly: ${result.requests} requests, ${result.events} events (${result.unchanged} unchanged), ` +
        // Said only when there was something to cancel.
        (result.cancelled + result.cancelFailed > 0
          ? `cancelled ${result.cancelled} (${result.cancelFailed} failed), `
          : '') +
        `linked ${result.linked}, hook ${result.hook}, ` +
        `${
          Object.entries(result.outcomes)
            .map(([k, v]) => `${k} ${v}`)
            .join(', ') || 'no bookings'
        }` +
        (result.more ? ', more to do' : ''),
    );
    return reply(200, result);
  } catch (e) {
    logFailure('sync-calendly', e);
    return reply(500, { error: 'try_again' });
  }
}
