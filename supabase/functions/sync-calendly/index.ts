// sync-calendly (brief §11): every 30 minutes from pg_cron (app.call_sync_calendly) with the shared
// secret in `x-cron-secret`; JWT verification is off for this function (config.jsonc), because no
// user is involved. The coach's Calendly personal access token (CALENDLY_TOKEN) reads Calendly and
// keeps the webhook subscription alive, made with CALENDLY_SIGNING_KEY, for the coach it belongs to
// (CALENDLY_COACH_ID); the service-role key passes what it finds to Postgres. See ../_shared/calendly.ts.
import { API, handleSync, type SyncDeps } from '../_shared/calendly.ts';
import { calendlyRest } from '../_shared/calendly_rest.ts';
import { MIN_SECRET_LENGTH } from '../_shared/purge_voice_notes.ts';
import { counted, makeUsageCounter } from '../_shared/usage.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const SUPABASE_URL = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = env.get('CRON_SECRET') ?? '';
const TOKEN = env.get('CALENDLY_TOKEN') ?? '';
const SIGNING_KEY = env.get('CALENDLY_SIGNING_KEY') ?? '';
// The coach whose Calendly the token is: only their link is ever resolved and synced.
const COACH_ID = env.get('CALENDLY_COACH_ID') ?? '';
const TIMEOUT_MS = 10_000;

async function calendly(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown) {
  // The token goes to Calendly's API and nowhere else.
  if (!url.startsWith(`${API}/`)) throw new Error('calendly 400');
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const deps: SyncDeps | null =
  SUPABASE_URL && SERVICE_ROLE_KEY && TOKEN && SIGNING_KEY.length >= MIN_SECRET_LENGTH
    ? { calendly, ...calendlyRest(SUPABASE_URL, SERVICE_ROLE_KEY), now: () => Date.now() }
    : null;

Deno.serve(
  counted('sync-calendly', countUsage, (req) =>
    handleSync(req, {
      secret: CRON_SECRET,
      deps,
      coachId: COACH_ID,
      hookUrl: `${SUPABASE_URL}/functions/v1/calendly-webhook`,
      signingKey: SIGNING_KEY,
    }),
  ),
);
