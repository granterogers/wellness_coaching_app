// invite-client (brief §5): the coach invites or re-invites a client. JWT verification stays on at
// the gateway; Postgres (public.invite_client, called with the coach's own JWT) checks the caller is
// the coach at AAL2 before anything is created. The service-role key is used for one call only:
// creating the sign-in account (Auth admin API) once Postgres has said the caller may invite.
// Plain fetch to PostgREST and Auth: no dependencies to download at cold start.
import { corsOrigin, handleInvite, json, type InviteInput, type RpcResult } from '../_shared/invite.ts';
import { makeResendSender } from '../_shared/resend.ts';
import { counted, countingSent, makeUsageCounter } from '../_shared/usage.ts';

const env = Deno.env;
const SUPABASE_URL = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
const ANON_KEY = env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APP_URL = env.get('APP_URL') || 'https://app.grantrogerswellness.com';
const TIMEOUT_MS = 10_000;
// The app's origin, plus any extra (comma-separated ALLOWED_ORIGINS, e.g. local dev on staging).
const ALLOWED_ORIGINS = [
  new URL(APP_URL).origin,
  ...(env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
];

const countUsage = makeUsageCounter(env);
const sendEmail = countingSent('invite', countUsage, makeResendSender(env));

async function inviteRpc(authorization: string, input: InviteInput) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/invite_client`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, authorization, 'content-type': 'application/json' },
    body: JSON.stringify({
      client_email: input.email,
      client_name: input.full_name,
      client_locale: input.locale,
      client_timezone: input.timezone,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok)
    return { data: null, error: { code: typeof body?.code === 'string' ? body.code : String(res.status) } };
  return { data: body as RpcResult, error: null };
}

async function createUser(email: string) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_ROLE_KEY,
      authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ email, email_confirm: true }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (res.ok) return { error: null };
  return { error: { code: typeof body?.error_code === 'string' ? body.error_code : String(res.status) } };
}

Deno.serve(
  counted('invite-client', countUsage, async (req) => {
    const authorization = req.headers.get('authorization') ?? '';
    try {
      return await handleInvite(req, {
        inviteRpc: (input) => inviteRpc(authorization, input),
        createUser,
        sendEmail,
        appUrl: APP_URL,
        allowedOrigins: ALLOWED_ORIGINS,
      });
    } catch (e) {
      console.error(`invite-client: ${e instanceof Error ? e.name : 'error'}`);
      return json(500, { error: 'server_error' }, corsOrigin(req, ALLOWED_ORIGINS));
    }
  }),
);
