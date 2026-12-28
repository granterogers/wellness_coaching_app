import { expect, test } from '@playwright/test';
import { blockBackend } from './session';

// Spanish is its own chunk, fetched only by a device that uses it (DECISIONS 2026-12-28). These
// run with no service worker, as a first visit does.
const SPANISH_CHUNK = /\/assets\/es-[\w-]+\.js$/;
// /join's heading: Welcome, or on an iPhone Safari tab, the step that installs the app first.
const ENGLISH = /^(Welcome|First, add the app to your Home Screen)$/;
const SPANISH = /^(Te damos la bienvenida|Primero, añade la app a tu pantalla de inicio)$/;

test.describe('the Spanish strings @core', () => {
  test.beforeEach(async ({ page, context }) => {
    await context.route('**/sw.js', (route) => route.abort());
    await blockBackend(page);
  });

  test('an English device never downloads them', async ({ page }) => {
    const spanish: string[] = [];
    page.on('request', (r) => {
      if (SPANISH_CHUNK.test(r.url())) spanish.push(r.url());
    });
    await page.goto('/join');
    await expect(page.getByRole('heading', { level: 1, name: ENGLISH })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(spanish).toEqual([]);
  });

  test('a Spanish device opens in Spanish, with nothing in English first', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await page.goto('/join');
    await expect(page.getByRole('heading', { level: 1, name: SPANISH })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('es');
  });

  test('if they can’t load, the app opens in English and says so to screen readers', async ({ page }) => {
    await page.route(SPANISH_CHUNK, (route) => route.abort('internetdisconnected'));
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await page.goto('/join');
    await expect(page.getByRole('heading', { level: 1, name: ENGLISH })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('if they fail once, the app turns Spanish when it tries again', async ({ page }) => {
    await page.clock.install();
    let failing = true;
    await page.route(SPANISH_CHUNK, (route) =>
      failing ? route.abort('internetdisconnected') : route.continue(),
    );
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await page.goto('/join');
    await expect(page.getByRole('heading', { level: 1, name: ENGLISH })).toBeVisible();
    failing = false;
    // The app tries again when the device comes back online, or in 30 s if it already says it is
    // (a headless browser may say either), so give it both.
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.clock.runFor(31_000);
    await expect(page.getByRole('heading', { level: 1, name: SPANISH })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  });

  test('if they stall, the app still opens, and turns Spanish as they land', async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(SPANISH_CHUNK, async (route) => {
      await held;
      await route.continue();
    });
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    // The held chunk keeps the page's load event from firing, so don't wait for it.
    await page.goto('/join', { waitUntil: 'commit' });
    // Well before the launch screen's 8 s cap, a screen is there, in English for now.
    await expect(page.getByRole('heading', { level: 1, name: ENGLISH })).toBeVisible({ timeout: 6000 });
    release();
    await expect(page.getByRole('heading', { level: 1, name: SPANISH })).toBeVisible();
  });
});
