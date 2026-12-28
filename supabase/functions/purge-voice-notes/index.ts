// purge-voice-notes (brief §15): removes voice and video notes recorded before a client withdrew
// that kind of consent, and video notes 30 days after they were sent. Called hourly by pg_cron (app.call_purge_voice_notes) with the shared secret in
// `x-cron-secret`; JWT verification is off for this function only (config.jsonc), because no user
// is involved. The service-role key reads the due notes and removes their files and rows. Plain
// fetch: nothing to download at cold start. See ../_shared/purge_voice_notes.ts.
import { NOTE_BUCKETS } from '../_shared/note_buckets.ts';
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

// A note's file is in voice-notes or, for a video note, video-notes (DECISIONS 2026-12-28): each path
// is asked of both (a file missing from one is fine), so no row goes while its file stays.
async function removeFiles(paths: string[]): Promise<void> {
  for (const bucket of NOTE_BUCKETS) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ prefixes: paths }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    if (!res.ok) throw new Error(`remove ${res.status}`);
  }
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
