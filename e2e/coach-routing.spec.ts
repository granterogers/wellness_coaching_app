import { expect, test } from '@playwright/test';
import { coachSession, json, openSignedIn, routeCoach, type Factor } from './coach';
import { BACKEND } from './session';

// Client screens are for clients: the coach who lands on /today (a bookmark, the Home Screen icon,
// signing in without ?next=coach) goes to the coach area instead.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];

test.describe('the coach on client screens', () => {
  test('a coach at AAL2 who opens /today goes straight to the coach area', async ({ page }) => {
    await routeCoach(page, { factors: FACTORS });
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
    await openSignedIn(page, coachSession('aal2', FACTORS), '/today');
    await expect(page).toHaveURL(/\/coach$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Coach' })).toBeVisible();
  });

  test('a coach signed in with only the email code is sent on once the role is known', async ({ page }) => {
    await routeCoach(page, { factors: FACTORS });
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
    await openSignedIn(page, coachSession('aal1', FACTORS), '/today');
    // Activation finds no client link and reads the coach role, then the authenticator step follows.
    await expect(page).toHaveURL(/\/coach$/);
    await expect(page.getByRole('textbox', { name: '6-digit code' })).toBeVisible();
  });
});
