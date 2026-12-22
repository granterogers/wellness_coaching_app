import { expect, test } from '@playwright/test';
import { blockBackend, routeTodayReads, signIn } from './session';

test.describe('screens that load when opened @core', () => {
  test.beforeEach(async ({ page }) => {
    await blockBackend(page);
    await routeTodayReads(page);
    await signIn(page);
  });

  const week = /\/assets\/Week-[^/]+\.js$/;
  const failed = /didn’t load|no se ha podido cargar/i;

  test('a screen whose code cannot load says so calmly and offers a reload', async ({ page }) => {
    // Week's code never arrives (offline before the app was saved on this device, say).
    await page.route(week, (route) => route.abort('internetdisconnected'));
    await page.goto('/week');
    await expect(page.getByRole('heading', { level: 1, name: failed })).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { before: boolean }).before = true;
    });
    await page.getByRole('button', { name: /try again|intentar/i }).click();
    // A reload: the page starts again, on the same screen.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { before?: boolean }).before ?? false))
      .toBe(false);
    await expect(page).toHaveURL(/\/week$/);
  });

  // Tagged @chromium-only: WebKit keeps a module that failed to load for the life of the page, even
  // across a reload (docs/TESTING.md).
  test('once the code arrives, Try again opens the screen @chromium-only', async ({ page }) => {
    await page.route(week, (route) => route.abort('internetdisconnected'));
    await page.goto('/week');
    await expect(page.getByRole('heading', { level: 1, name: failed })).toBeVisible();
    await page.unroute(week);
    await page.getByRole('button', { name: /try again|intentar/i }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: failed })).toHaveCount(0);
  });

  test('the tabs open offline once Today has been idle', async ({ page, context }) => {
    const fetched = new Set<string>();
    page.on('requestfinished', (r) => {
      const m = /\/assets\/(Week|Sessions|Me)-[^/]+\.js$/.exec(r.url());
      if (m?.[1]) fetched.add(m[1]);
    });
    await page.goto('/today');
    await expect.poll(() => [...fetched].sort()).toEqual(['Me', 'Sessions', 'Week']);
    await context.setOffline(true);
    await page.getByRole('link', { name: /^week$|^semana$/i }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
  });

  test('Today ships with the app; the other tabs are fetched once it is idle', async ({ page }) => {
    const fetched: string[] = [];
    page.on('request', (r) => {
      const m = /\/assets\/(Week|Sessions|Me)-[^/]+\.js$/.exec(r.url());
      if (m?.[1]) fetched.push(m[1]);
    });
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect.poll(() => [...new Set(fetched)].sort()).toEqual(['Me', 'Sessions', 'Week']);
  });
});
