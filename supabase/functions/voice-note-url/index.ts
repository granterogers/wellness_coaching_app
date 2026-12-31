// voice-note-url: see ../_shared/voice_note_url.ts. JWT verification stays on at the gateway.
// Postgres names the file with the caller's own JWT; the service-role key is used for one call
// only: signing that file, for at most 600 s. Plain fetch: nothing to download at cold start.
import { corsOrigin, json } from '../_shared/invite.ts';
import { handleVoiceNoteUrl, type NoteBucket, type NoteFile } from '../_shared/voice_note_url.ts';
import { counted, downloadCounted, makeDownloadCounter, makeUsageCounter } from '../_shared/usage.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const onSigned = downloadCounted(makeDownloadCounter(env));
const SUPABASE_URL = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
const ANON_KEY = env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APP_URL = env.get('APP_URL') || 'https://app.grantrogerswellness.com';
const TIMEOUT_MS = 10_000;
const ALLOWED_ORIGINS = [
  new URL(APP_URL).origin,
  ...(env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
];

function pathFor(authorization: string) {
  return async (noteId: number) => {
    // The note's bucket and file (none until its upload lands), on voice_note_to_play's terms.
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/note_file_to_play`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ note_id: noteId }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.json().catch(() => undefined);
    if (res.ok) {
      const row = Array.isArray(body) ? (body[0] as Partial<NoteFile> | undefined) : undefined;
      if (!row) return null;
      if (typeof row.bucket !== 'string' || typeof row.path !== 'string')
        throw new Error('note_file_to_play shape');
      return { bucket: row.bucket, path: row.path } as NoteFile;
    }
    if (res.status === 401) return 'unauthorised' as const;
    // 42501 (not theirs to hear, or no such note) comes back as 403, or 401 without a role.
    if (res.status === 403 || body?.code === '42501') return 'refused' as const;
    throw new Error(`note_file_to_play ${res.status}`);
  };
}

async function sign(path: string, expiresIn: number, bucket: NoteBucket): Promise<string> {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${bucket}/${path}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_ROLE_KEY,
      authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ expiresIn }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || typeof body?.signedURL !== 'string') throw new Error(`sign ${res.status}`);
  return body.signedURL as string;
}

Deno.serve(
  counted('voice-note-url', countUsage, async (req) => {
    try {
      return await handleVoiceNoteUrl(req, {
        pathFor: pathFor(req.headers.get('authorization') ?? ''),
        sign,
        onSigned,
        allowedOrigins: ALLOWED_ORIGINS,
      });
    } catch (e) {
      console.error(`voice-note-url: ${e instanceof Error ? e.name : 'error'}`);
      return json(500, { error: 'try_again' }, corsOrigin(req, ALLOWED_ORIGINS));
    }
  }),
);
