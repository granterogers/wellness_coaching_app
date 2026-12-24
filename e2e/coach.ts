import type { Page, Route } from '@playwright/test';
import { expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import thresholds from '../quality/thresholds.json' with { type: 'json' };
import { AUTH_STORAGE_KEY, BACKEND, blockBackend, fakeSession } from './session';

// Shared by the coach specs: a coach session at either assurance level, and the routes every
// coach page needs. Every Supabase call stays routed (see session.ts).

export const COACH_ID = '00000000-0000-4000-8000-00000000c0ac';
const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
export const QR =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="#fff"/><rect width="2" height="2" fill="#000"/></svg>';

export type Factor = { id: string; factor_type: 'totp'; status: 'verified' | 'unverified' };

/** A session at the given level; the stored user carries the factors auth-js would cache. */
export function coachSession(aal: 'aal1' | 'aal2', factors: Factor[] = [], { expired = false } = {}) {
  const base = fakeSession(COACH_ID);
  const exp = expired ? Math.floor(Date.now() / 1000) - 600 : base.expires_at;
  const amr = [
    { method: 'otp', timestamp: exp - 3600 },
    ...(aal === 'aal2' ? [{ method: 'totp', timestamp: exp - 60 }] : []),
  ];
  return {
    ...base,
    expires_at: exp,
    access_token: `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: COACH_ID, exp, role: 'authenticated', aal, amr })}.e2e`,
    user: { ...base.user, email: 'coach@example.com', factors },
  };
}

export const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * Stores the session, then opens `path`. Seeded once from a page with no back-end calls, not by an
 * init script: those re-run on every navigation, and a sign-out must stick.
 */
export async function openSignedIn(page: Page, session: object, path = '/coach') {
  await page.goto('/e2e-seed');
  await page.evaluate(
    ([key, value]) => {
      localStorage.setItem(key, value);
    },
    [AUTH_STORAGE_KEY, JSON.stringify(session)] as const,
  );
  await page.goto(path);
}

/**
 * The routes every coach test needs: who the user is, their factors and their role, and the
 * roster on the coach home (its rows and its next sessions) and its live channel (empty unless a
 * test routes its own: later routes win).
 */
export async function routeCoach(page: Page, { role = 'coach', factors = [] as Factor[] } = {}) {
  const attempted = await blockBackend(page);
  await page.route(`${BACKEND}/auth/v1/user`, json(200, { ...coachSession('aal1').user, factors }));
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, [{ role }]));
  await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/sessions*`, json(200, []));
  // The roster's live channel: page.route doesn't see WebSockets, so without this the socket would
  // reach a real local Supabase if one runs. Held open and never answered (later routes win).
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, () => {});
  return attempted;
}

export async function noSeriousAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const list = bad.map((v) => `${v.id}: ${v.help}`);
  expect(bad.filter((v) => v.impact === 'serious').length, list.join('\n')).toBeLessThanOrEqual(
    thresholds.axe.maxSerious,
  );
  expect(bad.filter((v) => v.impact === 'critical').length, list.join('\n')).toBeLessThanOrEqual(
    thresholds.axe.maxCritical,
  );
}
