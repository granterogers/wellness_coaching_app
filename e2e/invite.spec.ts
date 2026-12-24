import { expect, test, type Page, type Route } from '@playwright/test';
import { coachSession, json, noSeriousAxeViolations, openSignedIn, routeCoach, type Factor } from './coach';
import { BACKEND, blockBackend, fakeSession } from './session';

// The invite flow end to end (brief §5, Phase 3 exit): the coach invites a client from the coach
// area, the invite-client function answers, and the client opens the emailed /join link, enters
// the code and lands on Today. Every Supabase call is routed; the function itself is tested in
// supabase/functions (Deno) and the database half in pgTAP.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const INVITE = `${BACKEND}/functions/v1/invite-client`;

/**
 * The coach home has finished its first load (the roster's answer is on screen). Typing into the form
 * in the same instant it first appears could be lost on a loaded WebKit (seen in CI, 2026-12-24).
 */
const settled = (page: Page) => expect(page.getByText('Invite your first client below.')).toBeVisible();

test.describe('inviting a client', () => {
  test('the coach invites Ana, and Ana signs in from the link @core', async ({ page, browser }, testInfo) => {
    const coach = coachSession('aal2', FACTORS);
    const attempted = await routeCoach(page, { factors: FACTORS });
    // Every app start with a session asks to activate a pending link; for the coach it is a no-op.
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
    const calls: { body: unknown; authorization?: string; method: string }[] = [];
    await page.route(INVITE, async (route: Route) => {
      // Playwright answers the CORS preflight itself, so only the POST arrives here; the function's
      // CORS is covered by its Deno tests.
      const request = route.request();
      calls.push({
        method: request.method(),
        body: request.postDataJSON(),
        authorization: (await request.allHeaders()).authorization,
      });
      await json(200, {
        result: 'invited',
        client_id: 'c-ana',
        full_name: 'Ana Ruiz',
        locale: 'es',
        email: 'sent',
      })(route);
    });

    await openSignedIn(page, coach);
    await expect(page.getByRole('heading', { level: 2, name: 'Invite a client' })).toBeVisible();
    await noSeriousAxeViolations(page);

    await page.getByRole('textbox', { name: 'Name' }).fill('Ana Ruiz');
    await page.getByRole('textbox', { name: 'Email' }).fill('Ana@Example.com');
    await page.getByRole('radio', { name: 'Español' }).click();
    await page.getByRole('combobox', { name: 'Time zone' }).selectOption('Europe/Madrid');
    await page.getByRole('button', { name: 'Invite' }).click();

    await expect(page.getByText('Invite sent to Ana Ruiz.')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('');
    expect(calls).toEqual([
      {
        method: 'POST',
        body: { full_name: 'Ana Ruiz', email: 'ana@example.com', locale: 'es', timezone: 'Europe/Madrid' },
        // The coach's own AAL2 session, so Postgres makes the access decision (never a service key).
        authorization: `Bearer ${coach.access_token}`,
      },
    ]);
    expect(attempted).toEqual([]);

    // Ana, on her own phone, opens the link in the email the function sent.
    const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, locale } = testInfo.project.use;
    const phone = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      serviceWorkers: 'block',
      viewport,
      userAgent,
      isMobile,
      hasTouch,
      deviceScaleFactor,
      locale,
    });
    const ana = await phone.newPage();
    await blockBackend(ana);
    const otp: unknown[] = [];
    const activated: string[] = [];
    await ana.route(`${BACKEND}/auth/v1/otp*`, async (route) => {
      otp.push(route.request().postDataJSON());
      await json(200, {})(route);
    });
    await ana.route(`${BACKEND}/auth/v1/verify*`, json(200, fakeSession()));
    await ana.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, async (route) => {
      activated.push(route.request().method());
      await route.fulfill({ status: 204 });
    });
    await ana.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, [{ status: 'active' }]));

    await ana.goto(`/join#email=${encodeURIComponent('ana@example.com')}`);
    // In Safari on an iPhone the Home Screen guide comes first (brief §5); elsewhere, the email step.
    if (testInfo.project.name === 'iphone-15-webkit') {
      await expect(
        ana.getByRole('heading', { level: 1, name: 'First, add the app to your Home Screen' }),
      ).toBeVisible();
      await ana.getByRole('button', { name: 'Continue in the browser instead' }).click();
    }
    await expect(ana.getByRole('textbox', { name: 'Email' })).toHaveValue('ana@example.com');
    await ana.getByRole('button', { name: 'Send me a code' }).click();
    await ana.getByRole('textbox', { name: '6-digit code' }).fill('123456');
    await expect(ana).toHaveURL(/\/today$/);
    await expect(ana.getByRole('heading', { level: 1 })).toBeVisible();
    expect(otp).toEqual([expect.objectContaining({ email: 'ana@example.com', create_user: false })]);
    await expect.poll(() => activated).toEqual(['POST']);
    await phone.close();
  });

  test('a refusal explains itself and keeps the details', async ({ page }) => {
    await routeCoach(page, { factors: FACTORS });
    await page.route(INVITE, json(409, { error: 'linked_elsewhere' }));
    await openSignedIn(page, coachSession('aal2', FACTORS));
    await settled(page);
    await page.getByRole('textbox', { name: 'Name' }).fill('Ana Ruiz');
    await page.getByRole('textbox', { name: 'Email' }).fill('ana@example.com');
    await page.getByRole('button', { name: 'Invite' }).click();
    await expect(page.getByText('ana@example.com is already working with another coach.')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Ana Ruiz');
  });

  test('an unreachable function says so, and the next try goes through', async ({ page }) => {
    await routeCoach(page, { factors: FACTORS });
    let reachable = false;
    await page.route(INVITE, async (route) => {
      if (!reachable) {
        await route.abort('internetdisconnected');
        return;
      }
      await json(200, {
        result: 'resent',
        client_id: 'c-ana',
        full_name: 'Ana Ruiz',
        locale: 'en',
        email: 'sent',
      })(route);
    });
    await openSignedIn(page, coachSession('aal2', FACTORS));
    await settled(page);
    await page.getByRole('textbox', { name: 'Name' }).fill('Ana Ruiz');
    await page.getByRole('textbox', { name: 'Email' }).fill('ana@example.com');
    await page.getByRole('button', { name: 'Invite' }).click();
    await expect(page.getByText('We couldn’t connect. Check your connection and try again.')).toBeVisible();
    reachable = true;
    await page.getByRole('button', { name: 'Invite' }).click();
    await expect(page.getByText('Invite sent again to Ana Ruiz.')).toBeVisible();
    await expect(page.getByText('We couldn’t connect.')).toHaveCount(0);
  });

  test('a session that lost its authenticator level goes back to coach sign-in', async ({ page }) => {
    await routeCoach(page, { factors: FACTORS });
    await page.route(INVITE, json(403, { error: 'forbidden' }));
    await page.route(`${BACKEND}/auth/v1/logout*`, (route) => route.fulfill({ status: 204 }));
    await openSignedIn(page, coachSession('aal2', FACTORS));
    await settled(page);
    await page.getByRole('textbox', { name: 'Name' }).fill('Ana Ruiz');
    await page.getByRole('textbox', { name: 'Email' }).fill('ana@example.com');
    await page.getByRole('button', { name: 'Invite' }).click();
    await expect(page).toHaveURL(/\/join\?next=coach$/);
  });
});
