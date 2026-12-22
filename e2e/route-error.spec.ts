import { expect, test } from '@playwright/test';
import { blockBackend, routeTodayReads, signIn } from './session';

test.describe('screens that load when opened @core', () => {
  test.beforeEach(async ({ page }) => {
    await blockBackend(page);
    await routeTodayReads(page);
    await signIn(page);
  });

  test('a screen whose code cannot load says so calmly and offers a reload', async ({ page }) => {
    // Week's code never arrives (offline before the app was saved on this device, say).
    await page.route(/\/assets\/Week-[^/]+\.js$/, (route) => route.abort('internetdisconnected'));
    await page.goto('/week');
    await expect(
      page.getByRole('heading', { level: 1, name: /didn’t load|no se ha podido cargar/i }),
    ).toBeVisible();
    await page.unroute(/\/assets\/Week-[^/]+\.js$/);
    await page.getByRole('button', { name: /try again|intentar/i }).click();
    await expect(page).toHaveURL(/\/week$/);
    await expect(
      page.getByRole('heading', { level: 1, name: /didn’t load|no se ha podido cargar/i }),
    ).toBeHidden();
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
