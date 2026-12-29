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
    // A reload: the page starts again, on the same screen. Asked while the reload is under way, the
    // old page is gone before the new one answers: not there yet, so ask again.
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { before?: boolean }).before ?? false).catch(() => true),
      )
      .toBe(false);
    await expect(page).toHaveURL(/\/week$/);
  });

  test('a tab tapped before its code has arrived keeps the last screen until it has', async ({ page }) => {
    let release = () => {};
    const arrived = new Promise<void>((resolve) => (release = resolve));
    await page.route(week, async (route) => {
      await arrived;
      await route.continue();
    });
    await page.goto('/today');
    const today = page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Ana$/ });
    await expect(today).toBeVisible();
    await page.getByRole('navigation').getByRole('link', { name: 'Week' }).click();
    // A second later Week's code is still on its way: Today stays, never a loading line in its place.
    await page.waitForTimeout(1000);
    await expect(today).toBeVisible();
    await expect(page.getByText(/just a moment|un momento/i)).toHaveCount(0);
    release();
    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    await expect(today).toHaveCount(0);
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
