// session-reminders (brief §9): a session's reminders, 24 hours and 1 hour before, every 15 minutes
// from pg_cron (app.call_session_reminders) with the shared secret in `x-cron-secret`; JWT verification
// is off for this function (config.jsonc), because no user is involved. The service-role key claims
// what's due (public.claim_session_reminders), deletes devices the push service says are gone and notes
// successes; emails go through Resend (RESEND_API_KEY), each counted for the usage panel. The VAPID
// private key comes from VAPID_KEYS_JWK; without it the emails still go and each push counts as
// failed. After the reminders, the same run sends the message pushes due
// (public.claim_message_pushes; ../_shared/message_pushes.ts, DECISIONS 2026-12-30). See
// ../_shared/session_reminders.ts.
import type { ExportedVapidKeys } from 'jsr:@negrel/webpush@0.5.0';
import { makeResendSender } from '../_shared/resend.ts';
import { type MessageDeps, parseMessagePushes } from '../_shared/message_pushes.ts';
import { isLocalSupabase } from '../_shared/selftest_gate.ts';
import type { Device } from '../_shared/send_reminders.ts';
import {
  handleSessionReminders,
  sessionAppUrl,
  type SessionDeps,
  type SessionDue,
} from '../_shared/session_reminders.ts';
import { counted, countingSent, makeUsageCounter } from '../_shared/usage.ts';
import { sendPush } from '../_shared/webpush.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const SUPABASE_URL = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = env.get('CRON_SECRET') ?? '';
// A bad APP_URL leaves the function unconfigured (503) rather than failing to boot.
const APP_URL = sessionAppUrl(env.get('APP_URL'), isLocalSupabase(env));
// Who the push services may contact about this sender (VAPID `sub`): the app's address by default.
const CONTACT = env.get('VAPID_CONTACT') || (APP_URL ? new URL(APP_URL).origin : '');
const TIMEOUT_MS = 10_000;

function vapidKeys(): ExportedVapidKeys | null {
  try {
    const keys = JSON.parse(env.get('VAPID_KEYS_JWK') ?? '') as ExportedVapidKeys;
    return keys.publicKey && keys.privateKey ? keys : null;
  } catch {
    return null;
  }
}
const VAPID = vapidKeys();

const headers = {
  apikey: SERVICE_ROLE_KEY,
  authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  'content-type': 'application/json',
};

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

async function claim(_atIso: string, max: number): Promise<SessionDue[]> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/claim_session_reminders`, {
    method: 'POST',
    headers,
    // No at_time: the database's clock decides what is due, so a runtime clock far ahead can't claim
    // (and so silence) reminders early. `atIso` is only used for the wording.
    body: JSON.stringify({ max_rows: max }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body)) throw new Error(`claim ${res.status}`);
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  const rows = body
    .filter(
      (r) =>
        r &&
        typeof r.user_id === 'string' &&
        (r.kind === 'session_24h' || r.kind === 'session_1h') &&
        typeof r.session_id === 'string' &&
        (r.role === 'client' || r.role === 'coach') &&
        typeof r.timezone === 'string' &&
        typeof r.starts_at === 'string',
    )
    .map((r): SessionDue => ({
      user_id: r.user_id,
      kind: r.kind,
      session_id: r.session_id,
      role: r.role,
      locale: r.locale === 'es' ? 'es' : 'en',
      timezone: r.timezone,
      starts_at: r.starts_at,
      meeting_url: text(r.meeting_url),
      name: text(r.name) ?? '',
      with_name: text(r.with_name) ?? '',
      email: text(r.email),
      devices: Array.isArray(r.devices) ? r.devices.filter(isDevice) : [],
    }));
  // Already logged, so never sent: say how many (counts only), rather than lose them unseen.
  if (rows.length < body.length)
    console.error(`session-reminders: ${body.length - rows.length} rows unreadable`);
  return rows;
}

/** Ids go in the URL, so a hundred at a time. */
async function onDevices(ids: string[], init: RequestInit, step: string): Promise<void> {
  for (let i = 0; i < ids.length; i += 100) {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/push_subscriptions?id=in.(${ids.slice(i, i + 100).join(',')})`,
      {
        ...init,
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    await res.body?.cancel();
    if (!res.ok) throw new Error(`${step} ${res.status}`);
  }
}

const sendEmail = countingSent('session', countUsage, makeResendSender(env));

async function claimMessages(max: number) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/claim_message_pushes`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ max_rows: max }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body)) throw new Error(`claim messages ${res.status}`);
  const { rows, unreadable } = parseMessagePushes(body);
  if (unreadable) console.error(`session-reminders: ${unreadable} message rows unreadable`);
  return rows;
}

const deps = (vapid: ExportedVapidKeys | null): SessionDeps => ({
  claim,
  sendEmail,
  send: (device, payload, ttl) =>
    vapid
      ? sendPush(
          { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
          payload,
          vapid,
          CONTACT,
          { ttl },
        )
      : Promise.resolve({ ok: false, gone: false }),
  forget: (ids) => onDevices(ids, { method: 'DELETE' }, 'forget'),
  noteSuccess: (ids) =>
    onDevices(
      ids,
      { method: 'PATCH', body: JSON.stringify({ last_success_at: new Date().toISOString() }) },
      'note',
    ),
  now: () => Date.now(),
});

const messageDeps = (vapid: ExportedVapidKeys | null): MessageDeps => {
  const { send, forget, noteSuccess, now } = deps(vapid);
  return { claim: claimMessages, send, forget, noteSuccess, now };
};

Deno.serve(
  counted('session-reminders', countUsage, (req) =>
    handleSessionReminders(req, {
      secret: CRON_SECRET,
      appUrl: APP_URL ?? '',
      deps: APP_URL ? deps(VAPID) : null,
      messages: APP_URL ? messageDeps(VAPID) : undefined,
    }),
  ),
);
