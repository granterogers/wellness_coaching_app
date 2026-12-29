// coach-notify (DECISIONS 2026-12-29): the coach's email updates. pg_cron calls it every 15 minutes
// with the shared secret in `x-cron-secret` (app.call_coach_notify, only when something is queued);
// the coach area calls it with the coach's own JWT to email a confirmation code or a test. JWT
// verification is off at the gateway (config.jsonc), because pg_cron sends no JWT: a browser request
// is checked by PostgREST itself, as Postgres runs each RPC with the coach's token and decides. The
// service-role key claims the queued emails (public.claim_coach_emails) and makes a code once Postgres
// has said the coach asked for one (public.issue_coach_email_code). Emails go through Resend
// (RESEND_API_KEY), each counted for the usage panel. See ../_shared/coach_notify.ts.
import { coachAppUrl, type CoachDeps, handleCoachNotify, type Rpc } from '../_shared/coach_notify.ts';
import { makeResendSender } from '../_shared/resend.ts';
import { isLocalSupabase } from '../_shared/selftest_gate.ts';
import { counted, countingSent, makeUsageCounter } from '../_shared/usage.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const SUPABASE_URL = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
const ANON_KEY = env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = env.get('CRON_SECRET') ?? '';
// A bad APP_URL leaves the function unconfigured (503) rather than failing to boot.
const APP_URL = coachAppUrl(env.get('APP_URL'), isLocalSupabase(env));
// The app's origin, plus any extra (comma-separated ALLOWED_ORIGINS, e.g. local dev on staging).
const ALLOWED_ORIGINS = [
  ...(APP_URL ? [new URL(APP_URL).origin] : []),
  ...(env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
];
const TIMEOUT_MS = 10_000;

const sendEmail = countingSent('coach', countUsage, makeResendSender(env));

/** An RPC through PostgREST, with the given key and token. */
async function rpc(
  name: string,
  apikey: string,
  authorization: string,
  args: unknown,
): Promise<Rpc<unknown>> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey, authorization, 'content-type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body: unknown = await res.json().catch(() => null);
  if (res.ok) return { ok: true, data: body };
  const code = (body as { code?: unknown } | null)?.code;
  return { ok: false, status: res.status, code: typeof code === 'string' ? code : String(res.status) };
}

const service = `Bearer ${SERVICE_ROLE_KEY}`;

async function claim(max: number): Promise<unknown[]> {
  const r = await rpc('claim_coach_emails', SERVICE_ROLE_KEY, service, { max_rows: max });
  if (!r.ok) throw new Error(`claim ${r.status}`);
  if (!Array.isArray(r.data)) throw new Error('claim 502');
  return r.data;
}

const coach = (authorization: string): CoachDeps => ({
  requestCode: (address) => rpc('request_coach_email_code', ANON_KEY, authorization, { address }),
  issueCode: (coachId) => rpc('issue_coach_email_code', SERVICE_ROLE_KEY, service, { coach: coachId }),
  testTarget: () => rpc('coach_test_email', ANON_KEY, authorization, {}),
  sendEmail,
  now: () => Date.now(),
});

Deno.serve(
  counted('coach-notify', countUsage, (req) =>
    handleCoachNotify(req, {
      secret: CRON_SECRET,
      appUrl: APP_URL ?? '',
      allowedOrigins: ALLOWED_ORIGINS,
      run: APP_URL && SUPABASE_URL && SERVICE_ROLE_KEY ? { claim, sendEmail, now: () => Date.now() } : null,
      coach: APP_URL && SUPABASE_URL && ANON_KEY && SERVICE_ROLE_KEY ? coach : null,
    }),
  ),
);
