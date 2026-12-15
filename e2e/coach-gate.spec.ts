import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import thresholds from '../quality/thresholds.json' with { type: 'json' };
import { AUTH_STORAGE_KEY, BACKEND, blockBackend, fakeSession } from './session';

// The coach area opens only for the coach at AAL2 (brief §5, §10): email code at /join?next=coach,
// then the authenticator code, set up on first use. Every Supabase call here is routed.

test.use({ serviceWorkers: 'block' });

const COACH_ID = '00000000-0000-4000-8000-00000000c0ac';
const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const QR =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="#fff"/><rect width="2" height="2" fill="#000"/></svg>';

type Factor = { id: string; factor_type: 'totp'; status: 'verified' | 'unverified' };

/** A session at the given level; the stored user carries the factors auth-js would cache. */
function coachSession(aal: 'aal1' | 'aal2', factors: Factor[] = [], { expired = false } = {}) {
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

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * Stores the session, then opens `path`. Seeded once from a page with no back-end calls, not by an
 * init script: those re-run on every navigation, and a sign-out must stick.
 */
async function openSignedIn(page: Page, session: object, path = '/coach') {
  await page.goto('/e2e-seed');
  await page.evaluate(
    ([key, value]) => {
      localStorage.setItem(key, value);
    },
    [AUTH_STORAGE_KEY, JSON.stringify(session)] as const,
  );
  await page.goto(path);
}

/** The routes every coach test needs: who the user is, their factors and their role. */
async function routeCoach(page: Page, { role = 'coach', factors = [] as Factor[] } = {}) {
  const attempted = await blockBackend(page);
  await page.route(`${BACKEND}/auth/v1/user`, json(200, { ...coachSession('aal1').user, factors }));
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, [{ role }]));
  return attempted;
}

async function noSeriousAxeViolations(page: Page) {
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

test.describe('coach gate', () => {
  test('first sign-in: email code, then set up the authenticator, then the coach area @core', async ({
    page,
  }) => {
    const attempted = await routeCoach(page);
    const verify: unknown[] = [];
    await page.route(`${BACKEND}/auth/v1/otp*`, json(200, {}));
    await page.route(`${BACKEND}/auth/v1/verify*`, json(200, coachSession('aal1')));
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
    await page.route(
      `${BACKEND}/auth/v1/factors`,
      json(200, {
        id: 'f-new',
        type: 'totp',
        friendly_name: 'Authenticator app',
        totp: { qr_code: QR, secret: 'JBSWY3DPEHPK3PXPJBSWY3DP', uri: 'otpauth://totp/x' },
      }),
    );
    await page.route(
      `${BACKEND}/auth/v1/factors/f-new/challenge`,
      json(200, { id: 'ch-1', type: 'totp', expires_at: 0 }),
    );
    await page.route(`${BACKEND}/auth/v1/factors/f-new/verify`, async (route) => {
      verify.push(route.request().postDataJSON());
      await json(
        200,
        coachSession('aal2', [{ id: 'f-new', factor_type: 'totp', status: 'verified' }]),
      )(route);
    });

    await page.goto('/coach');
    await expect(page).toHaveURL(/\/join\?next=coach$/);
    await page.getByRole('textbox', { name: 'Email' }).fill('coach@example.com');
    await page.getByRole('button', { name: 'Send me a code' }).click();
    await page.getByRole('textbox', { name: '6-digit code' }).fill('111111');

    await expect(page).toHaveURL(/\/coach$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Set up your authenticator app' }),
    ).toBeVisible();
    const qr = page.getByRole('img', { name: 'QR code for your authenticator app' });
    await expect(qr).toBeVisible();
    // The SVG really decoded (a stray # in an unencoded data URI would cut it short).
    await expect.poll(() => qr.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(page.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP')).toBeVisible();
    await expect(page.getByRole('textbox', { name: '6-digit code' })).toBeFocused();
    await noSeriousAxeViolations(page);

    await page.getByRole('textbox', { name: '6-digit code' }).fill('222222');
    await expect(page.getByRole('heading', { level: 1, name: 'Coach' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    expect(verify).toEqual([{ challenge_id: 'ch-1', code: '222222' }]);
    expect(attempted).toEqual([]);
  });

  test('a returning coach enters the authenticator code; a wrong one reads calmly', async ({ page }) => {
    const factors: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
    await routeCoach(page, { factors });
    const enrolled: string[] = [];
    await page.route(`${BACKEND}/auth/v1/factors`, async (route) => {
      enrolled.push(route.request().method());
      await route.abort();
    });
    await page.route(
      `${BACKEND}/auth/v1/factors/f1/challenge`,
      json(200, { id: 'ch-2', type: 'totp', expires_at: 0 }),
    );
    let codes = 0;
    await page.route(`${BACKEND}/auth/v1/factors/f1/verify`, async (route) => {
      codes++;
      if (codes === 1)
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          // As Supabase Auth answers: the version header (exposed to the page by CORS) tells
          // auth-js to read `code`.
          headers: {
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'X-Total-Count, Link, X-Supabase-Api-Version',
            'x-supabase-api-version': '2024-01-01',
          },
          body: JSON.stringify({ code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' }),
        });
      else await json(200, coachSession('aal2', factors))(route);
    });

    await openSignedIn(page, coachSession('aal1', factors));
    await expect(
      page.getByRole('heading', { level: 1, name: 'Enter your authenticator code' }),
    ).toBeVisible();
    await noSeriousAxeViolations(page);
    const code = page.getByRole('textbox', { name: '6-digit code' });
    await code.fill('000000');
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveText(
      'That code didn’t work. Codes change every 30 seconds, so try the current one.',
    );
    await expect(code).toHaveAttribute('aria-invalid', 'true');
    await code.fill('333333');
    await expect(page.getByRole('heading', { level: 1, name: 'Coach' })).toBeVisible();
    expect(enrolled).toEqual([]);
  });

  test('a coach already at AAL2 goes straight in, and signing out returns to the email step', async ({
    page,
  }) => {
    const factors: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
    await routeCoach(page, { factors });
    await openSignedIn(page, coachSession('aal2', factors));
    await expect(page.getByRole('heading', { level: 1, name: 'Coach' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/join\?next=coach$/);
    await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_STORAGE_KEY)).toBeNull();
  });

  test('a signed-in client is never offered the authenticator steps', async ({ page }) => {
    await routeCoach(page, { role: 'client' });
    const factorCalls: string[] = [];
    await page.route(`${BACKEND}/auth/v1/factors**`, async (route) => {
      factorCalls.push(route.request().url());
      await route.abort();
    });
    await openSignedIn(page, coachSession('aal1'));
    await expect(page.getByRole('heading', { level: 1, name: 'This area is for Grant' })).toBeVisible();
    await page.getByRole('link', { name: 'Go to Today' }).click();
    await expect(page).toHaveURL(/\/today$/);
    expect(factorCalls).toEqual([]);
  });

  test('a session the server no longer accepts is cleared and goes back to sign in', async ({ page }) => {
    await blockBackend(page);
    await page.route(
      `${BACKEND}/auth/v1/user`,
      json(403, { code: 'session_not_found', msg: 'Session not found' }),
    );
    await openSignedIn(page, coachSession('aal1'));
    await expect(page).toHaveURL(/\/join\?next=coach$/);
    await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_STORAGE_KEY)).toBeNull();
  });

  test('an unreachable server offers a retry', async ({ page }) => {
    await routeCoach(page);
    let fail = true;
    await page.route(`${BACKEND}/auth/v1/user`, async (route) => {
      if (fail) await route.abort('internetdisconnected');
      else await json(200, coachSession('aal1').user)(route);
    });
    await page.route(
      `${BACKEND}/auth/v1/factors`,
      json(200, {
        id: 'f-new',
        type: 'totp',
        totp: { qr_code: QR, secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x' },
      }),
    );
    await openSignedIn(page, coachSession('aal1'));
    await expect(page.getByRole('alert')).toContainText('Something went wrong');
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Set up your authenticator app' }),
    ).toBeVisible();
  });

  test('an expired session that cannot refresh offline is kept, not signed out', async ({ page }) => {
    // auth-js retries a failed refresh with back-off for up to 30 s before giving up.
    test.setTimeout(75_000);
    const attempted = await blockBackend(page);
    await openSignedIn(page, coachSession('aal2', [], { expired: true }));
    await expect(page.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByRole('alert')).toContainText('We couldn’t connect');
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_STORAGE_KEY)).not.toBeNull();
    expect(attempted).toContain('POST /auth/v1/token');
    expect(attempted).not.toContain('POST /auth/v1/logout');
  });

  test('a signed-in coach who opens /join?next=coach goes back to the coach area', async ({ page }) => {
    const factors: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
    await routeCoach(page, { factors });
    await openSignedIn(page, coachSession('aal2', factors), '/join?next=coach');
    await expect(page).toHaveURL(/\/coach$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Coach' })).toBeVisible();
  });

  test.describe('on an iPhone', () => {
    test.use({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
    });

    test('the coach sign-in skips the Home Screen guide clients get', async ({ page }) => {
      const attempted = await blockBackend(page);
      await page.goto('/join?next=coach');
      await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
      await expect(page.getByRole('heading', { name: /add the app to your home screen/i })).toHaveCount(0);
      expect(attempted).toEqual([]);
    });
  });
});
