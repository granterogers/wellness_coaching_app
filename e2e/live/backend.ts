import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, type BrowserContext, type Page, type Request } from '@playwright/test';
import { AUTH_STORAGE_KEY, BACKEND } from '../session';

// Live tests run against the local Supabase stack (`pnpm db:start`), with its seed and the live
// client from `fixture.sql`. Local development values only, from `supabase status -o env` (CI's
// e2e-live job exports them): the anon key the e2e build lacks, the JWT secret to sign a session,
// the service key to read what landed, and the database URL to add the fixture.
const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: export the local stack's keys (docs/TESTING.md)`);
  return value;
};
const ANON = () => env('SUPABASE_ANON_KEY');

/** The live e2e client (`fixture.sql`): active, consenting, three practices due every day. */
export const CLIENT = { id: '11111111-1111-4111-8111-00000000e2e1', email: 'live.e2e@example.test' };

const FIXTURE = fileURLToPath(new URL('./fixture.sql', import.meta.url));

/** Adds the live client to the local database (as postgres; safe to run again). */
export function applyFixture(): void {
  execFileSync('psql', [env('SUPABASE_DB_URL'), '-v', 'ON_ERROR_STOP=1', '-q', '-f', FIXTURE], {
    stdio: 'pipe',
  });
}

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A real session for `userId`, signed with the local JWT secret: PostgREST accepts it. */
function session(userId: string, email: string, aal: 'aal1' | 'aal2' = 'aal1') {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 3600;
  const head = b64url({ alg: 'HS256', typ: 'JWT' });
  const body = b64url({
    sub: userId,
    email,
    role: 'authenticated',
    aud: 'authenticated',
    aal,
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

/** A request's headers with the local anon key, which the e2e build doesn't carry. */
export const withKey = (request: Request) => ({ ...request.headers(), apikey: ANON() });

/**
 * Signs the context in as the live client (activated and onboarded on this device, as an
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
  await context.route(`${BACKEND}/**`, (route) => route.continue({ headers: withKey(route.request()) }));
}

/** Reads PostgREST as `userId` (a signed local session, at `aal`), as the app would. */
export async function readAs<T>(
  path: string,
  userId: string,
  email: string,
  aal: 'aal1' | 'aal2',
): Promise<T> {
  const response = await fetch(`${BACKEND}/rest/v1/${path}`, {
    headers: { apikey: ANON(), authorization: `Bearer ${session(userId, email, aal).access_token}` },
  });
  if (!response.ok) throw new Error(`GET ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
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

export interface Tick {
  programme_item_id: string;
  client_generated_id: string;
  completed_at: string;
  status: string;
}

/** Every tick the client has. */
export async function tickRows(client = CLIENT): Promise<Tick[]> {
  const select = 'programme_item_id,client_generated_id,completed_at,status';
  return (await (await rest(`completions?select=${select}&client_id=eq.${client.id}`)).json()) as Tick[];
}

/** Ticks per practice as a sorted list of counts: [1, 1, 1] is three practices, one tick each. */
export async function counts(client = CLIENT): Promise<number[]> {
  const per: Record<string, number> = {};
  for (const row of await tickRows(client))
    per[row.programme_item_id] = (per[row.programme_item_id] ?? 0) + 1;
  return Object.values(per).sort();
}

/** Clears the client's ticks (and their feedback), so each test starts from an unticked day. */
export async function clearTicks(client = CLIENT): Promise<void> {
  await rest(`completions?client_id=eq.${client.id}`, 'DELETE');
}

/**
 * Records the writes a context sends to `record_completion` and every RPC answer that came back
 * refused. The database keeps one tick per practice and day whatever arrives, so "no duplicates"
 * is checked on the device: one write id per tick, the stored tick is that write, and nothing the
 * device sent was turned away.
 */
export function watchTicks(context: BrowserContext) {
  const sent: { item: string; id: string; completedAt: string }[] = [];
  const refused: string[] = [];
  context.on('request', (request) => {
    if (!request.url().includes('/rest/v1/rpc/record_completion')) return;
    const body = request.postDataJSON() as {
      item: string;
      client_generated_id: string;
      completed_at: string;
    };
    sent.push({ item: body.item, id: body.client_generated_id, completedAt: body.completed_at });
  });
  context.on('response', (response) => {
    if (response.url().includes('/rest/v1/rpc/') && response.status() >= 400)
      refused.push(`${response.status()} ${response.url()}`);
  });
  return {
    sent,
    refused,
    /** The distinct write ids sent per practice. */
    idsByItem(): Record<string, string[]> {
      const ids: Record<string, Set<string>> = {};
      for (const s of sent) (ids[s.item] ??= new Set()).add(s.id);
      return Object.fromEntries(Object.entries(ids).map(([item, set]) => [item, [...set]]));
    },
  };
}

/** The practices on Today. */
export const cards = (page: Page) =>
  page.getByRole('button').filter({ has: page.locator('.practice-title') });

/** Nothing on Today is still waiting on this device. */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator('.practice-queued')).toHaveCount(0, { timeout: 30_000 });
}
