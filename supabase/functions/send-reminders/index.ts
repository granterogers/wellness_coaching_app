// send-reminders (brief §9): the daily reminder and the weekly reflection reminder, every 15 minutes
// from pg_cron (app.call_send_reminders) with the shared secret in `x-cron-secret`; JWT verification is
// off for this function only (config.jsonc), because no user is involved. The service-role key claims
// what's due (public.claim_reminders), deletes devices the push service says are gone and notes
// successes. The VAPID private key comes from VAPID_KEYS_JWK (scripts/gen-vapid.ts). See
// ../_shared/send_reminders.ts.
import type { ExportedVapidKeys } from 'jsr:@negrel/webpush@0.5.0';
import { type Device, type Due, handleReminders, type ReminderDeps } from '../_shared/send_reminders.ts';
import { counted, makeUsageCounter } from '../_shared/usage.ts';
import { sendPush } from '../_shared/webpush.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const SUPABASE_URL = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = env.get('CRON_SECRET') ?? '';
// A bad APP_URL leaves the function unconfigured (503) rather than failing to boot.
const APP_URL = (() => {
  const raw = env.get('APP_URL') || 'https://app.grantrogerswellness.com';
  try {
    return new URL(raw).protocol === 'https:' ? raw : null;
  } catch {
    return null;
  }
})();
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

async function claim(atIso: string, max: number): Promise<Due[]> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/claim_reminders`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ at_time: atIso, max_rows: max }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body)) throw new Error(`claim ${res.status}`);
  return body
    .filter(
      (r) =>
        r &&
        typeof r.user_id === 'string' &&
        (r.kind === 'daily' || r.kind === 'reflection') &&
        typeof r.local_date === 'string' &&
        typeof r.left_count === 'number' &&
        typeof r.expires_at === 'string',
    )
    .map((r) => ({
      user_id: r.user_id,
      kind: r.kind,
      local_date: r.local_date,
      locale: r.locale === 'es' ? 'es' : 'en',
      left_count: r.left_count,
      expires_at: r.expires_at,
      devices: Array.isArray(r.devices) ? r.devices.filter(isDevice) : [],
    }));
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

const deps = (vapid: ExportedVapidKeys): ReminderDeps => ({
  claim,
  send: (device, payload, ttl) =>
    sendPush(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
      payload,
      vapid,
      CONTACT,
      { ttl },
    ),
  forget: (ids) => onDevices(ids, { method: 'DELETE' }, 'forget'),
  noteSuccess: (ids) =>
    onDevices(
      ids,
      { method: 'PATCH', body: JSON.stringify({ last_success_at: new Date().toISOString() }) },
      'note',
    ),
  now: () => Date.now(),
});

Deno.serve(
  counted('send-reminders', countUsage, (req) =>
    handleReminders(req, {
      secret: CRON_SECRET,
      appUrl: APP_URL ?? '',
      deps: VAPID && APP_URL ? deps(VAPID) : null,
    }),
  ),
);
