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

const EVENT_URI = /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9_-]{1,100}$/;
const SUBSCRIPTION_URI = /^https:\/\/api\.calendly\.com\/webhook_subscriptions\/[A-Za-z0-9_-]{1,100}$/;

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
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return reply(413, { error: 'too_large' });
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

export interface LinkRow {
  booking_url: string;
  event_type_uri: string | null;
}

export interface CalendlyResponse {
  status: number;
  body: unknown;
}

export interface SyncDeps {
  /** A Calendly API request (only ever to API), with the coach's token. */
  calendly(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown): Promise<CalendlyResponse>;
  start(): Promise<LinkRow[]>;
  setEventType(bookingUrl: string, eventTypeUri: string): Promise<void>;
  apply: Apply;
  now(): number;
}

export interface SyncResult {
  requests: number;
  linked: number;
  hook: 'ok' | 'created' | 'skipped';
  events: number;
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

class Spent extends Error {}

/**
 * The sync: resolve links to event types, keep the webhook subscription alive (Calendly disables
 * one after a day of failed deliveries; a disabled one is deleted and made again with our signing
 * key, which Calendly never shows back), and apply every booking of the coach's event types in
 * the next 60 days, cancelled ones included. At most MAX_REQUESTS calls to Calendly a run.
 */
export async function syncCalendly(
  deps: SyncDeps,
  { hookUrl, signingKey }: { hookUrl: string; signingKey: string },
): Promise<SyncResult> {
  const started = deps.now();
  const result: SyncResult = {
    requests: 0,
    linked: 0,
    hook: 'skipped',
    events: 0,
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

  try {
    const me = obj((await call('GET', `${API}/users/me`)).resource);
    const user = str(me.uri);
    const org = str(me.current_organization);
    if (!user || !org) throw new Error('calendly 502');
    const links = await deps.start();
    const types = new Set(links.flatMap((l) => (l.event_type_uri ? [l.event_type_uri] : [])));

    const unresolved = links.filter((l) => !l.event_type_uri);
    if (unresolved.length) {
      await list(`${API}/event_types?user=${encodeURIComponent(user)}&count=100`, async (et) => {
        const uri = str(et.uri);
        const link = str(et.scheduling_url);
        if (!uri || !link) return;
        for (const l of unresolved) {
          if (!types.has(uri) && sameLink(l.booking_url, link)) {
            await deps.setEventType(l.booking_url, uri);
            types.add(uri);
            result.linked++;
          }
        }
      });
    }

    if (signingKey.length >= MIN_SECRET_LENGTH) {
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
    }

    if (types.size) {
      const from = new Date(started).toISOString();
      const to = new Date(started + SYNC_DAYS * 86_400_000).toISOString();
      const events: Json[] = [];
      await list(
        `${API}/scheduled_events?user=${encodeURIComponent(user)}&min_start_time=${from}&max_start_time=${to}` +
          '&sort=start_time:asc&count=100',
        (ev) => {
          if (types.has(str(ev.event_type) ?? '') && EVENT_URI.test(str(ev.uri) ?? '')) events.push(ev);
          return Promise.resolve();
        },
      );
      for (const ev of events) {
        await list(`${ev.uri}/invitees?count=100`, async (invitee) => {
          const outcome = await deps.apply(toBooking(invitee, ev));
          result.outcomes[outcome] = (result.outcomes[outcome] ?? 0) + 1;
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
    hookUrl,
    signingKey,
  }: { secret: string; deps: SyncDeps | null; hookUrl: string; signingKey: string },
): Promise<Response> {
  if (secret.length < MIN_SECRET_LENGTH || deps === null) return reply(503, { error: 'not_configured' });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  if (!secretMatches(req.headers.get('x-cron-secret'), secret)) return reply(401, { error: 'unauthorised' });
  try {
    const result = await syncCalendly(deps, { hookUrl, signingKey });
    console.log(
      `sync-calendly: ${result.requests} requests, ${result.events} events, linked ${result.linked}, ` +
        `hook ${result.hook}, ${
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
