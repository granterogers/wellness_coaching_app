// purge-voice-notes (brief §15): removes voice notes recorded before a client withdrew voice-note
// consent. Called hourly by pg_cron (app.call_purge_voice_notes) with the shared secret in
// `x-cron-secret`; JWT verification is off for this function only (config.jsonc), because no user
// is involved. The service-role key reads the due notes and removes their files and rows. Plain
// fetch: nothing to download at cold start. See ../_shared/purge_voice_notes.ts.
import { type DueNote, handlePurge } from '../_shared/purge_voice_notes.ts';
import { counted, makeUsageCounter } from '../_shared/usage.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const SUPABASE_URL = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = env.get('CRON_SECRET') ?? '';
const TIMEOUT_MS = 10_000;

const headers = {
  apikey: SERVICE_ROLE_KEY,
  authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  'content-type': 'application/json',
};

async function listDue(max: number): Promise<DueNote[]> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/voice_notes_to_purge`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ max_rows: max }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body)) throw new Error(`list ${res.status}`);
  return body.filter(
    (n): n is DueNote =>
      n && typeof n.id === 'number' && typeof n.client_id === 'string' && typeof n.storage_path === 'string',
  );
}

async function removeFiles(paths: string[]): Promise<void> {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/voice-notes`, {
    method: 'DELETE',
    headers,
    body: JSON.stringify({ prefixes: paths }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await res.body?.cancel();
  if (!res.ok) throw new Error(`remove ${res.status}`);
}

async function deleteRows(ids: number[]): Promise<number> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/voice_notes?id=in.(${ids.join(',')})`, {
    method: 'DELETE',
    headers: { ...headers, prefer: 'return=representation' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body)) throw new Error(`delete ${res.status}`);
  return body.length;
}

Deno.serve(
  counted('purge-voice-notes', countUsage, (req) =>
    handlePurge(req, {
      secret: CRON_SECRET,
      deps: { listDue, removeFiles, deleteRows, now: () => Date.now() },
    }),
  ),
);
