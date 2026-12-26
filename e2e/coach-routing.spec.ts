import { expect, test } from '@playwright/test';
import { coachSession, json, openSignedIn, routeCoach, type Factor } from './coach';
import { BACKEND } from './session';

// Client screens are for clients: the coach who lands on /today (a bookmark, the Home Screen icon,
// signing in without ?next=coach) goes to the coach area instead. Only the profile role decides;
// a client can never be bounced between the two.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const COACH_ID = '00000000-0000-4000-8000-00000000c0ac';

test.describe('the coach on client screens', () => {
  test('a coach signed in with only the email code is sent on once activation reads the role', async ({
    page,
  }) => {
    await routeCoach(page, { factors: FACTORS });
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
    await openSignedIn(page, coachSession('aal1', FACTORS), '/today');
    await expect(page).toHaveURL(/\/coach$/);
    await expect(page.getByRole('textbox', { name: '6-digit code' })).toBeVisible();
  });

  test('once the coach area has read the role, /today goes straight there with no activation', async ({
    page,
  }) => {
    // Activation is not routed (blockBackend aborts it), so only the gate's record can redirect.
    const attempted = await routeCoach(page, { factors: FACTORS });
    await openSignedIn(page, coachSession('aal2', FACTORS));
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
    await page.goto('/today');
    await expect(page).toHaveURL(/\/coach$/);
    expect(attempted.filter((call) => call.includes('activate_my_membership')).length).toBeGreaterThan(0);
  });

  test('a client at AAL2 (an authenticator enrolled through the API) stays on Today', async ({ page }) => {
    await routeCoach(page, { role: 'client', factors: FACTORS });
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, [{ status: 'active' }]));
    await openSignedIn(page, coachSession('aal2', FACTORS), '/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/today$/);
  });

  test('a stale coach record is cleared by the coach area, and Today then stays put', async ({ page }) => {
    await routeCoach(page, { role: 'client' });
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, [{ status: 'active' }]));
    await page.goto('/e2e-seed');
    await page.evaluate((id) => {
      localStorage.setItem(`grw-coach:${id}`, '1');
    }, COACH_ID);
    await openSignedIn(page, coachSession('aal1'), '/today');
    await expect(page.getByRole('heading', { level: 1, name: 'This area is for your coach' })).toBeVisible();
    await page.getByRole('link', { name: /Today/ }).click();
    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByRole('heading', { level: 1, name: 'This area is for your coach' })).toHaveCount(0);
  });
});
