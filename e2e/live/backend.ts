import { createHmac } from 'node:crypto';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { AUTH_STORAGE_KEY, BACKEND } from '../session';

// Live tests run against the local Supabase stack (`pnpm db:start && pnpm db:reset`), with its
// seed. Local development keys only, from `supabase status -o env` (CI's e2e-live job exports them):
// the anon key the e2e build lacks, the JWT secret to sign a session for a seeded client, and the
// service key to read what landed.
const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: export the local stack's keys (docs/TESTING.md)`);
  return value;
};
const ANON = () => env('SUPABASE_ANON_KEY');

/** Priya: an active, consenting seeded client with three practices due every day. */
export const CLIENT = { id: '11111111-1111-4111-8111-000000000104', email: 'priya@example.test' };

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A real session for `userId`, signed with the local JWT secret: PostgREST accepts it. */
function session(userId: string, email: string) {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 3600;
  const head = b64url({ alg: 'HS256', typ: 'JWT' });
  const body = b64url({
    sub: userId,
    email,
    role: 'authenticated',
    aud: 'authenticated',
    aal: 'aal1',
    iat: now,
    exp,
    session_id: '00000000-0000-4000-8000-00000000e2e1',
  });
  const signature = createHmac('sha256', env('SUPABASE_JWT_SECRET'))
    .update(`${head}.${body}`)
    .digest('base64url');
  return {
    access_token: `${head}.${body}.${signature}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    refresh_token: 'live-e2e-refresh-token',
    user: {
      id: userId,
      aud: 'authenticated',
      role: 'authenticated',
      email,
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-12-01T00:00:00Z',
    },
  };
}

/**
 * Signs the context in as the seeded client (activated and onboarded on this device, as an
 * installed app is) and adds the local anon key to every call to the back end.
 */
export async function signInLive(context: BrowserContext, client = CLIENT): Promise<void> {
  const value = JSON.stringify(session(client.id, client.email));
  await context.addInitScript(
    ([key, stored, id]) => {
      localStorage.setItem(key, stored);
      localStorage.setItem(`grw-activated:${id}`, '1');
      localStorage.setItem(`grw-onboarded:${id}`, '1');
    },
    [AUTH_STORAGE_KEY, value, client.id] as const,
  );
  await context.route(`${BACKEND}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), apikey: ANON() } }),
  );
}

async function rest(path: string, method = 'GET'): Promise<Response> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const response = await fetch(`${BACKEND}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response;
}

/** The client's ticks from yesterday on (their today, in any zone), as item → count. */
export async function ticks(client = CLIENT): Promise<Record<string, number>> {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const rows = (await (
    await rest(`completions?select=programme_item_id&client_id=eq.${client.id}&scheduled_for=gte.${since}`)
  ).json()) as { programme_item_id: string }[];
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.programme_item_id] = (counts[row.programme_item_id] ?? 0) + 1;
  return counts;
}

/** Clears the client's recent ticks (and their feedback), so each test starts from an unticked day. */
export async function clearTicks(client = CLIENT): Promise<void> {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  await rest(`completions?client_id=eq.${client.id}&scheduled_for=gte.${since}`, 'DELETE');
}

/** The practices on Today. */
export const cards = (page: Page) =>
  page.getByRole('button').filter({ has: page.locator('.practice-title') });

/** Nothing on Today is still waiting on this device. */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator('.practice-queued')).toHaveCount(0, { timeout: 30_000 });
}
