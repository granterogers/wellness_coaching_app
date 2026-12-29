// retention (brief §15): daily from pg_cron (app.call_retention) with the shared secret in
// `x-cron-secret`; JWT verification is off for this function (config.jsonc), because no user is
// involved. The service-role key claims what is due (public.claim_retention), confirms the reminders
// Resend accepted and gives back the claims of those it didn't, asks whether an account may still go,
// lists and removes its voice-note files, and asks Postgres to delete the account
// (public.retention_delete). Emails go through Resend
// (RESEND_API_KEY), each counted for the usage panel. No call sends a time: Postgres's clock decides
// what is due. See ../_shared/retention.ts.
import { makeResendSender } from '../_shared/resend.ts';
import type { PersonBucket } from '../_shared/note_buckets.ts';
import {
  handleRetention,
  retentionAppUrl,
  type RetentionDeps,
  type RetentionRow,
} from '../_shared/retention.ts';
import { isLocalSupabase } from '../_shared/selftest_gate.ts';
import { counted, countingSent, makeUsageCounter } from '../_shared/usage.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const SUPABASE_URL = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = env.get('CRON_SECRET') ?? '';
// A bad APP_URL leaves the function unconfigured (503) rather than failing to boot.
const APP_URL = retentionAppUrl(env.get('APP_URL'), isLocalSupabase(env));
const TIMEOUT_MS = 10_000;
const PAGE = 100;

const headers = {
  apikey: SERVICE_ROLE_KEY,
  authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  'content-type': 'application/json',
};

async function rpc(name: string, body: unknown): Promise<{ status: number; ok: boolean; json: unknown }> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: res.status, ok: res.ok, json: await res.json().catch(() => null) };
}

const text = (v: unknown) => (typeof v === 'string' ? v : null);

async function claim(max: number): Promise<RetentionRow[]> {
  const r = await rpc('claim_retention', { max_rows: max });
  if (!r.ok || !Array.isArray(r.json)) throw new Error(`claim ${r.status}`);
  return (r.json as Record<string, unknown>[])
    .filter((x) => x && (x.action === 'remind' || x.action === 'delete'))
    .map((x) => ({
      action: x.action as RetentionRow['action'],
      user_id: text(x.user_id),
      email: text(x.email),
      locale: text(x.locale),
      name: text(x.name),
      due_on: text(x.due_on),
      delete_on: text(x.delete_on),
    }));
}

async function reminderSent(userId: string, dueOn: string): Promise<void> {
  const r = await rpc('retention_reminder_sent', { target: userId, due_on: dueOn });
  if (!r.ok) throw new Error(`confirm ${r.status}`);
}

async function mayDelete(userId: string): Promise<boolean> {
  const r = await rpc('retention_may_delete', { target: userId });
  if (!r.ok) throw new Error(`check ${r.status}`);
  return r.json === true;
}

async function reminderFailed(userId: string, dueOn: string): Promise<void> {
  const r = await rpc('retention_reminder_failed', { target: userId, due_on: dueOn });
  if (!r.ok) throw new Error(`unclaim ${r.status}`);
}

async function listFiles(userId: string, bucket: PersonBucket): Promise<string[]> {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${bucket}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ prefix: `${userId}/`, limit: PAGE, offset: 0 }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body)) throw new Error(`list ${res.status}`);
  // Names are relative to the prefix; a folder has no id.
  return body
    .filter((o) => o && typeof o.name === 'string')
    .map((o) => `${userId}/${o.name as string}${o.id ? '' : '/'}`);
}

async function removeFiles(paths: string[], bucket: PersonBucket): Promise<void> {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}`, {
    method: 'DELETE',
    headers,
    body: JSON.stringify({ prefixes: paths }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await res.body?.cancel();
  if (!res.ok) throw new Error(`remove ${res.status}`);
}

async function deleteAccount(userId: string): Promise<boolean> {
  const r = await rpc('retention_delete', { target: userId });
  if (!r.ok) throw new Error(`delete ${r.status}`);
  return r.json === true;
}

const deps: RetentionDeps | null =
  SUPABASE_URL && SERVICE_ROLE_KEY
    ? {
        claim,
        sendEmail: countingSent('retention', countUsage, makeResendSender(env)),
        reminderSent,
        reminderFailed,
        mayDelete,
        listFiles,
        removeFiles,
        deleteAccount,
        now: () => Date.now(),
      }
    : null;

Deno.serve(
  counted('retention', countUsage, (req) =>
    handleRetention(req, { secret: CRON_SECRET, appUrl: APP_URL, deps }),
  ),
);
