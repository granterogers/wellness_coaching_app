import { expect, test } from '@playwright/test';
import { AUTH_STORAGE_KEY, BACKEND, blockBackend, fakeSession, routeTodayReads } from './session';

// A session ended on another device (revoked, or the account deleted): supabase-js's refresh is
// refused, it ends the session, and this device's data goes with it, as on signing out.

/** Signed in with an access token already expired, so opening the app refreshes it first. */
async function expiredSession(page: import('@playwright/test').Page) {
  const session = fakeSession();
  const past = Math.floor(Date.now() / 1000) - 60;
  await page.goto('/join');
  await page.evaluate(
    ([key, value, id]) => {
      localStorage.setItem(key, value);
      localStorage.setItem(`grw-activated:${id}`, '1');
      localStorage.setItem(`grw-onboarded:${id}`, '1');
      // Something of this person's on the device (a write waiting to be sent).
      return new Promise<void>((resolve) => {
        const open = indexedDB.open('e2e-left-behind', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('s');
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
      });
    },
    [AUTH_STORAGE_KEY, JSON.stringify({ ...session, expires_at: past }), session.user.id] as const,
  );
}

test.describe('a session ended elsewhere', () => {
  test('a refused refresh signs this device out, clears it, and sign-in says why @core', async ({ page }) => {
    await blockBackend(page);
    await routeTodayReads(page);
    const refreshes: string[] = [];
    await page.route(`${BACKEND}/auth/v1/token?grant_type=refresh_token`, async (route) => {
      refreshes.push(route.request().method());
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 400,
          error_code: 'refresh_token_not_found',
          msg: 'Invalid Refresh Token: Refresh Token Not Found',
        }),
      });
    });
    await expiredSession(page);
    await page.goto('/today');

    await expect(page).toHaveURL(/\/join$/);
    await expect(
      page.getByRole('status').filter({ hasText: 'You were signed out on this device.' }),
    ).toBeVisible();
    expect(refreshes.length).toBeGreaterThan(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_STORAGE_KEY)).toBeNull();
    const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
    expect(dbs).not.toContain('e2e-left-behind');
    // Shown once: a reload of sign-in no longer says it.
    await page.reload();
    await expect(page.getByText('You were signed out on this device.')).toHaveCount(0);
  });

  test('offline, an expired token keeps the session and the screen', async ({ page }) => {
    const attempted = await blockBackend(page);
    await routeTodayReads(page);
    await expiredSession(page);
    await page.goto('/today');
    // The refresh couldn't reach the server (connection refused): nothing is cleared.
    await expect.poll(() => attempted.some((a) => a.includes('/auth/v1/token'))).toBe(true);
    await expect(page).toHaveURL(/\/today$/);
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_STORAGE_KEY)).not.toBeNull();
  });
});

test.describe('a session ended elsewhere, in Spanish', () => {
  test.use({ locale: 'es-ES' });
  test('sign-in says why in Spanish', async ({ page }) => {
    await blockBackend(page);
    await page.route(`${BACKEND}/auth/v1/token?grant_type=refresh_token`, (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ code: 400, error_code: 'session_not_found', msg: 'Session not found' }),
      }),
    );
    await routeTodayReads(page);
    await expiredSession(page);
    await page.goto('/today');
    await expect(page).toHaveURL(/\/join$/);
    await expect(page.getByText('Se cerró tu sesión en este dispositivo.')).toBeVisible();
  });
});
