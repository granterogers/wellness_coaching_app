// practice-audio-url: a practice's recording or demo video; see ../_shared/practice_audio_url.ts.
// JWT verification stays on at the gateway.
// Postgres names the file with the caller's own JWT; the service-role key is used for one call
// only: signing that file, for at most 600 s. Plain fetch: nothing to download at cold start.
import { corsOrigin, json } from '../_shared/invite.ts';
import { handlePracticeAudioUrl, type PracticeFileKind } from '../_shared/practice_audio_url.ts';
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
  return async (practiceId: string, kind: PracticeFileKind) => {
    const rpc = kind === 'video' ? 'practice_video_to_play' : 'practice_audio_to_play';
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${rpc}`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ practice: practiceId }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.json().catch(() => undefined);
    if (res.ok) return typeof body === 'string' ? body : null;
    if (res.status === 401) return 'unauthorised' as const;
    // 42501 (not theirs to read, or no such practice) comes back as 403, or 401 without a role.
    if (res.status === 403 || body?.code === '42501') return 'refused' as const;
    throw new Error(`${rpc} ${res.status}`);
  };
}

async function sign(path: string, expiresIn: number, bucket: string): Promise<string> {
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
  counted('practice-audio-url', countUsage, async (req) => {
    try {
      return await handlePracticeAudioUrl(req, {
        pathFor: pathFor(req.headers.get('authorization') ?? ''),
        sign,
        onSigned,
        allowedOrigins: ALLOWED_ORIGINS,
      });
    } catch (e) {
      console.error(`practice-audio-url: ${e instanceof Error ? e.name : 'error'}`);
      return json(500, { error: 'try_again' }, corsOrigin(req, ALLOWED_ORIGINS));
    }
  }),
);
