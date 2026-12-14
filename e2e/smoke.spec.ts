import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { signIn } from './session';

test.describe('app shell @core', () => {
  // Client screens need a session; signed-out visitors go to /join (e2e/join-auth.spec.ts).
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('root redirects to /today and renders', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('unknown routes fall back to the SPA', async ({ page }) => {
    await page.goto('/does-not-exist');
    await expect(page.getByRole('link', { name: /today|hoy/i })).toBeVisible();
  });

  test('no coach chunk loads on /today', async ({ page }) => {
    const scripts: string[] = [];
    page.on('request', (r) => {
      if (r.resourceType() === 'script') scripts.push(r.url());
    });
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(scripts.filter((u) => /Coach/i.test(u))).toEqual([]);
  });

  test('/today has no serious or critical axe violations', async ({ page }) => {
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

test.describe('installability @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('manifest has the required fields', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest');
    expect(res.ok()).toBe(true);
    const m = (await res.json()) as Record<string, unknown>;
    expect(m).toMatchObject({
      id: '/today',
      start_url: '/today',
      scope: '/',
      display: 'standalone',
      short_name: 'GR Wellness',
    });
  });

  // Tagged @chromium-only: Playwright's WebKit build cannot run service workers (docs/TESTING.md).
  test('service worker registers and controls the page @chromium-only', async ({ page }) => {
    await page.goto('/today');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    const controlled = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      return navigator.serviceWorker.controller !== null;
    });
    expect(controlled).toBe(true);
  });
});
