import { expect, test, type Page } from '@playwright/test';
import { AUTH_STORAGE_KEY, BACKEND, blockBackend, fakeSession, routeTodayReads } from './session';

// A session ended on another device (revoked, or the account deleted): supabase-js's refresh is
// refused, it ends the session, and this device's data goes with it, as on signing out.

/** idb-keyval's store (src/adapters/queue.ts, voiceOutbox.ts and the query cache keep theirs there). */
function keyval<T>(page: Page, action: 'put' | 'keys', entries: [string, unknown][] = []): Promise<T> {
  return page.evaluate(
    ([action, entries]) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('keyval-store');
        open.onupgradeneeded = () => open.result.createObjectStore('keyval');
        open.onerror = () => {
          reject(open.error ?? new Error('open failed'));
        };
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('keyval', action === 'put' ? 'readwrite' : 'readonly');
          const store = tx.objectStore('keyval');
          if (action === 'put') for (const [k, v] of entries) store.put(v, k);
          const all = store.getAllKeys();
          tx.oncomplete = () => {
            db.close();
            resolve(all.result);
          };
          tx.onerror = () => {
            reject(tx.error ?? new Error('transaction failed'));
          };
        };
      }),
    [action, entries] as const,
  ) as Promise<T>;
}

/**
 * Signed in, once (not on every page, as `signIn` is), with an access token already expired unless
 * `fresh`, so opening the app refreshes it first. This person has a tick waiting to be sent, a cached
 * screen, and another database on the device.
 */
async function storedSession(page: Page, { fresh = false } = {}): Promise<string> {
  const session = fakeSession();
  const expires = Math.floor(Date.now() / 1000) + (fresh ? 3600 : -60);
  await page.goto('/join');
  await page.evaluate(
    ([key, value, id]) => {
      localStorage.setItem(key, value);
      localStorage.setItem(`grw-activated:${id}`, '1');
      localStorage.setItem(`grw-onboarded:${id}`, '1');
      return new Promise<void>((resolve) => {
        const open = indexedDB.open('e2e-left-behind', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('s');
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
      });
    },
    [AUTH_STORAGE_KEY, JSON.stringify({ ...session, expires_at: expires }), session.user.id] as const,
  );
  await keyval(page, 'put', [
    [`grw-queue:${session.user.id}`, [{ client_generated_id: 'e2e-tick' }]],
    [`grw-query-cache:${session.user.id}`, { clientState: { queries: [] } }],
  ]);
  // Leave sign-in, so nothing it started can navigate while the test opens the app.
  await page.goto('about:blank');
  return session.user.id;
}

test.describe('a session ended elsewhere', () => {
  test('a refused refresh signs this device out, clears it, and sign-in says why @core', async ({ page }) => {
    await blockBackend(page);
    await routeTodayReads(page);
    // Stored before the refusal is routed: sign-in, open while it is stored, could refresh it too.
    const id = await storedSession(page);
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
    // Only until the page starts: sign-in may already be opening before it has finished loading.
    await page.goto('/today', { waitUntil: 'commit' });

    await expect(page).toHaveURL(/\/join$/);
    await expect(
      page.getByRole('status').filter({ hasText: 'You were signed out on this device.' }),
    ).toBeVisible();
    expect(refreshes.length).toBeGreaterThan(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_STORAGE_KEY)).toBeNull();
    const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
    expect(dbs).not.toContain('e2e-left-behind');
    // The refusal may not be the end of this person's access (a lost reply to an earlier refresh,
    // a rate limit): the tick not yet sent stays, under their own id, for when they sign in again.
    expect(await keyval<string[]>(page, 'keys')).toEqual([`grw-queue:${id}`]);
    // Shown once: a reload of sign-in no longer says it.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('You were signed out on this device.')).toHaveCount(0);
  });

  test('offline, an expired token keeps the session and the screen', async ({ page }) => {
    const attempted = await blockBackend(page);
    await routeTodayReads(page);
    await storedSession(page);
    await page.goto('/today');
    // The refresh couldn't reach the server (connection refused): supabase-js tries again, so a
    // second attempt shows the first was taken as worth retrying, and nothing is cleared.
    const refreshes = () => attempted.filter((a) => a.includes('/auth/v1/token')).length;
    await expect.poll(refreshes, { timeout: 10_000 }).toBeGreaterThan(1);
    await expect(page).toHaveURL(/\/today$/);
    // Still in the app (its reads wait for the refresh), not sent to sign-in.
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_STORAGE_KEY)).not.toBeNull();
    await expect(page.getByText('You were signed out on this device.')).toHaveCount(0);
  });

  test('signing out on this device is not taken for a session ended elsewhere', async ({ page }) => {
    await blockBackend(page);
    await routeTodayReads(page);
    await page.route(`${BACKEND}/auth/v1/logout*`, (route) => route.fulfill({ status: 204 }));
    await storedSession(page, { fresh: true });
    await page.goto('/me');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/join$/);
    // Sign-in has opened (on an iPhone in the browser, with its install step first).
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('You were signed out on this device.')).toHaveCount(0);
  });
});

test.describe('a session ended elsewhere, in Spanish', () => {
  test.use({ locale: 'es-ES' });
  test('sign-in says why in Spanish', async ({ page }) => {
    await blockBackend(page);
    await routeTodayReads(page);
    await storedSession(page);
    await page.route(`${BACKEND}/auth/v1/token?grant_type=refresh_token`, (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ code: 400, error_code: 'session_not_found', msg: 'Session not found' }),
      }),
    );
    await page.goto('/today', { waitUntil: 'commit' });
    await expect(page).toHaveURL(/\/join$/);
    await expect(page.getByText('Se cerró tu sesión en este dispositivo.')).toBeVisible();
  });
});
