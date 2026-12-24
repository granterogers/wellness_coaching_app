import type { Page, Route } from '@playwright/test';

// The e2e build points supabase-js at a placeholder back end (`pnpm build:e2e`, CI's build step).
// Nothing listens there: tests route every call they expect and abort the rest.
export const BACKEND = 'http://127.0.0.1:54321';
export const AUTH_STORAGE_KEY = 'grw-auth';
export const TEST_USER_ID = '00000000-0000-4000-8000-000000000e2e';

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A session shaped like the one auth-js stores and the verify endpoint returns. */
export function fakeSession(userId = TEST_USER_ID) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: userId, exp, role: 'authenticated', aal: 'aal1' })}.e2e`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    refresh_token: 'e2e-refresh-token',
    user: {
      id: userId,
      aud: 'authenticated',
      role: 'authenticated',
      email: 'ana@example.com',
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-12-01T00:00:00Z',
    },
  };
}

/**
 * A signed-in, already activated and onboarded client: what an installed app holds after the first
 * sign-in. Set `activated: false` for a client whose activation never got through, and
 * `onboarded: false` for one who hasn't been through onboarding on this device.
 */
export async function signIn(
  page: Page,
  { activated = true, onboarded = true }: { activated?: boolean; onboarded?: boolean } = {},
) {
  const session = fakeSession();
  await page.addInitScript(
    ([key, value, activatedKey, onboardedKey]) => {
      localStorage.setItem(key, value);
      if (activatedKey) localStorage.setItem(activatedKey, '1');
      if (onboardedKey) localStorage.setItem(onboardedKey, '1');
    },
    [
      AUTH_STORAGE_KEY,
      JSON.stringify(session),
      activated ? `grw-activated:${session.user.id}` : '',
      onboarded ? `grw-onboarded:${session.user.id}` : '',
    ] as const,
  );
}

/**
 * Aborts every call to the placeholder back end and returns the list of what was attempted.
 * Register it first: routes added later take precedence, so a test's own routes still answer.
 */
export async function blockBackend(page: Page): Promise<string[]> {
  const attempted: string[] = [];
  await page.route(`${BACKEND}/**`, async (route: Route) => {
    attempted.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.abort('connectionrefused');
  });
  return attempted;
}

/**
 * Answers what Today reads on load (the profile, the live programmes, what's due, the supplements and
 * the points' history) with an empty day, and the client shell's settings reads (language, theme, consents), for tests about
 * something else that land on Today. The links read (is coaching open?) answers no link, so the app
 * shows as before; a test about the links routes them after this.
 */
export async function routeTodayReads(page: Page): Promise<void> {
  const answer = (body: unknown) => (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(
    `${BACKEND}/rest/v1/profiles*`,
    answer({ full_name: 'Ana López', timezone: 'Europe/London' }),
  );
  await page.route(`${BACKEND}/rest/v1/programmes*`, answer([]));
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, answer([]));
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, answer([]));
  // Today's supplements (DECISIONS 2026-12-23): none.
  await page.route(`${BACKEND}/rest/v1/rpc/supplement_days`, answer([]));
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    answer({ reminders_enabled: true, theme: 'system' }),
  );
  await page.route(`${BACKEND}/rest/v1/current_consents*`, answer([]));
  // Today's points (src/client/points/data.ts): the weeks reflected and the days' history.
  await page.route(`${BACKEND}/rest/v1/reflections*`, answer([]));
  await page.route(`${BACKEND}/rest/v1/rpc/progress_days`, answer([]));
}
