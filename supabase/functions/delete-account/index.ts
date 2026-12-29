// delete-account (brief §8): a client deletes their own account. JWT verification stays on at the
// gateway. Postgres says who the caller is (public.my_account, with their own JWT), and the
// voice-note files are listed and removed with that same JWT (the storage policies let a client
// manage their own folder). The service-role key is used for one call only: deleting the auth
// user, once Postgres has named the caller as a client. Plain fetch: nothing to download at cold
// start. See ../_shared/delete_account.ts for the order of steps.
import { type Account, handleDeleteAccount, type PersonBucket } from '../_shared/delete_account.ts';
import { corsOrigin, json } from '../_shared/invite.ts';
import { counted, makeUsageCounter } from '../_shared/usage.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const SUPABASE_URL = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
const ANON_KEY = env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APP_URL = env.get('APP_URL') || 'https://app.grantrogerswellness.com';
const TIMEOUT_MS = 10_000;
const PAGE = 100;
const ALLOWED_ORIGINS = [
  new URL(APP_URL).origin,
  ...(env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
];

function asCaller(authorization: string) {
  const headers = { apikey: ANON_KEY, authorization, 'content-type': 'application/json' };

  async function whoAmI(): Promise<Account | null | 'unauthorised'> {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/my_account`, {
      method: 'POST',
      headers,
      body: '{}',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 401 || res.status === 403) return 'unauthorised';
    if (!res.ok) throw new Error(`my_account ${res.status}`);
    const row = Array.isArray(body) ? body[0] : null;
    return row && typeof row.id === 'string' && typeof row.role === 'string'
      ? { id: row.id, role: row.role }
      : null;
  }

  async function listFiles(id: string, bucket: PersonBucket): Promise<string[]> {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ prefix: `${id}/`, limit: PAGE, offset: 0 }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(body)) throw new Error(`list ${res.status}`);
    // Names are relative to the prefix; a folder has no id.
    return body
      .filter((o) => o && typeof o.name === 'string')
      .map((o) => `${id}/${o.name as string}${o.id ? '' : '/'}`);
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

  async function authUserId(): Promise<string | null | 'unauthorised'> {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body && typeof body.id === 'string') return body.id as string;
    // A deleted user's token is refused with user_not_found, an ended session's with
    // session_not_found; anything else is an outage, not "gone".
    if (body?.error_code === 'user_not_found') return null;
    if (body?.error_code === 'session_not_found') return 'unauthorised';
    throw new Error(`user ${res.status}`);
  }

  return { whoAmI, authUserId, listFiles, removeFiles };
}

async function deleteUser(id: string): Promise<boolean> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { apikey: SERVICE_ROLE_KEY, authorization: `Bearer ${SERVICE_ROLE_KEY}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.ok) {
    await res.body?.cancel();
    return true;
  }
  // Already gone (another device finished first) only when Auth says so, not any 404.
  const body = await res.json().catch(() => null);
  return res.status === 404 && body?.error_code === 'user_not_found';
}

Deno.serve(
  counted('delete-account', countUsage, async (req) => {
    try {
      return await handleDeleteAccount(req, {
        ...asCaller(req.headers.get('authorization') ?? ''),
        deleteUser,
        allowedOrigins: ALLOWED_ORIGINS,
      });
    } catch (e) {
      console.error(`delete-account: ${e instanceof Error ? e.name : 'error'}`);
      return json(500, { error: 'try_again' }, corsOrigin(req, ALLOWED_ORIGINS));
    }
  }),
);
