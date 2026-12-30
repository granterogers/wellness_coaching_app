import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { coachSession, openSignedIn, routeCoach } from './coach';
import { routeGuided } from './guided';
import { BACKEND, routeTodayReads, signIn } from './session';
import { parseHeadersFile } from '../scripts/headers.ts';

// The Content Security Policy and the other headers Cloudflare Pages serves from dist/_headers
// (scripts/headers.ts), applied here as Pages applies them: `vite preview` doesn't read _headers, so
// every response from the app's origin gets the `/*` headers from the built file (the service
// worker's script and the shell it precaches included). Any violation fails the test, so a library
// that injects an inline script or style attribute, or a call to an origin the policy doesn't name, is
// caught before it ships.

const headersText = readFileSync(new URL('../dist/_headers', import.meta.url), 'utf8');
const rules = parseHeadersFile(headersText);
const pageHeaders = Object.fromEntries(rules.get('/*') ?? []);

/** Whether an inline script runs on the page (it must not, under the policy). */
const inlineScriptRuns = (page: Page) =>
  page.evaluate(() => {
    const s = document.createElement('script');
    s.textContent = 'window.__ran = true';
    document.head.append(s);
    return (window as unknown as { __ran?: boolean }).__ran === true;
  });

async function underPolicy(page: Page): Promise<() => Promise<string[]>> {
  const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost:4173').origin;
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener('securitypolicyviolation', (e) => {
      seen.push(`${e.effectiveDirective} ${e.blockedURI}`);
    });
  });
  // On the context, so the service worker's own requests (its script, the shell it precaches) get
  // the headers too: page.route doesn't see requests a service worker answers or makes.
  await page.context().route(`${origin}/**`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...pageHeaders } });
  });
  return () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
}

test.describe('under the deployed headers', () => {
  test.use({ serviceWorkers: 'block' });

  test('the built _headers holds the policy and the other headers @core', () => {
    const csp = pageHeaders['content-security-policy'] ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain(`connect-src 'self' ${BACKEND} ws://127.0.0.1:54321`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("style-src-attr 'none'");
    expect(csp).not.toContain('unsafe-eval');
    // Only inline <style> elements are allowed (vaul and the scroll lock add them): never scripts.
    expect(csp.split('; ').filter((d) => d.includes('unsafe-inline'))).toEqual([
      "style-src-elem 'self' 'unsafe-inline'",
    ]);
    expect(pageHeaders['permissions-policy']).toContain('microphone=(self)');
    expect(pageHeaders['x-content-type-options']).toBe('nosniff');
    expect(rules.get('/assets/*')?.get('cache-control')).toContain('immutable');
    expect(rules.get('/sw.js')?.get('cache-control')).toBe('no-cache');
    // The shell names the headers' hash, so a change to them alone updates the service worker.
    const hash = createHash('sha256').update(headersText).digest('hex').slice(0, 16);
    const shell = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
    expect(shell).toContain(`<meta name="gr-headers" content="${hash}">`);
  });

  test('the check sees a violation when there is one (inline script and style attribute refused) @core', async ({
    page,
  }) => {
    const violations = await underPolicy(page);
    await page.goto('/styleguide');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await inlineScriptRuns(page)).toBe(false);
    await page.evaluate(() => {
      document.body.setAttribute('style', 'outline: 1px solid');
    });
    await expect
      .poll(violations)
      .toEqual(expect.arrayContaining([expect.stringMatching(/^script-src-elem /)]));
    await expect
      .poll(violations)
      .toEqual(expect.arrayContaining([expect.stringMatching(/^style-src-attr /)]));
  });

  test('the styleguide (the design system, scrolled to the end) runs with no violation @core', async ({
    page,
  }) => {
    const violations = await underPolicy(page);
    await page.goto('/styleguide');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await expect.poll(() => page.evaluate(() => window.scrollY > 0)).toBe(true);
    expect(await violations()).toEqual([]);
  });

  test('Today, its practice sheet and a toast run with no violation @core', async ({ page }) => {
    const violations = await underPolicy(page);
    await signIn(page);
    await routeTodayReads(page);
    const item = {
      item_id: 'a',
      programme_id: 'p1',
      practice_id: 'pr-a',
      type: 'breathwork',
      title_en: 'Box breathing',
      title_es: 'Respiración cuadrada',
      instructions_en: 'Breathe in for four, hold for four.',
      instructions_es: 'Inhala en cuatro, sostén en cuatro.',
      duration_min: 5,
      media_url: null,
      time_of_day: 'morning',
      sort_order: 1,
      cadence: 'daily',
      status: null,
      rest_day: false,
    };
    const ok = (body: unknown) => ({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
    await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, (r) => r.fulfill(ok([item])));
    await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, (r) => r.fulfill(ok({})));
    await page.route(`${BACKEND}/rest/v1/completions*`, (r) => r.fulfill(ok({ id: 7 })));
    await page.route(`${BACKEND}/rest/v1/feedback*`, (r) => r.fulfill(ok({})));
    await page.goto('/today');
    await page.getByRole('button', { name: 'Done: Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Steady' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Marked as done' })).toBeVisible();
    for (const tab of ['Week', 'Sessions', 'Me']) {
      await page.getByRole('link', { name: tab }).click();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
    expect(await violations()).toEqual([]);
  });

  test('a guided practice runs under the policy: its pacer, and a recording played from the device @core', async ({
    page,
  }) => {
    const violations = await underPolicy(page);
    await signIn(page);
    await routeGuided(page);
    await page.goto('/today');
    await page.getByRole('button', { name: 'Start Box breathing' }).click();
    const box = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(box.getByText('Breath 1 of 7')).toBeVisible();
    await box.press('Escape');
    await expect(box).toBeHidden();
    // The recording plays from a blob: URL (media-src), downloaded from the back end (connect-src).
    await page.getByRole('button', { name: 'Start Yoga Nidra' }).click();
    const nidra = page.getByRole('dialog', { name: 'Yoga Nidra' });
    await expect(nidra.getByRole('button', { name: 'Pause' })).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  test('the coach area (its lazy chunk and styles) runs with no violation @core', async ({ page }) => {
    const violations = await underPolicy(page);
    await routeCoach(page, { factors: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] });
    await openSignedIn(page, coachSession('aal2', [{ id: 'f1', factor_type: 'totp', status: 'verified' }]));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  test('the guide film page (/guide) loads its film, poster and captions with no violation @core', async ({
    page,
  }) => {
    const violations = await underPolicy(page);
    await page.goto('/guide');
    await expect(page.getByRole('heading', { level: 1, name: 'How the app works' })).toBeVisible();
    const video = page.locator('video.film-video');
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState > 0)).toBe(true);
    // The captions track is read under media-src too, once shown.
    await video.evaluate((el: HTMLVideoElement) => {
      const track = el.textTracks[0];
      if (track) track.mode = 'hidden';
    });
    await expect
      .poll(() => video.evaluate((el: HTMLVideoElement) => el.textTracks[0]?.cues?.length ?? 0))
      .toBeGreaterThan(0);
    expect(await violations()).toEqual([]);
  });
});

test.describe('sign-in drawn ahead, under the deployed headers', () => {
  // A signed-out visitor on an English, non-iOS browser: the page shows before the app's script.
  test.use({
    serviceWorkers: 'block',
    locale: 'en-GB',
    userAgent:
      'Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  });

  test('shows before the app’s script, and is taken over, with no violation @core', async ({ page }) => {
    const violations = await underPolicy(page);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Falls back to the policy's route once let go, so the script gets the headers too.
    await page.route(/\/assets\/.+\.js$/, async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto('/join', { waitUntil: 'commit' });
    await expect(page.getByRole('heading', { level: 1, name: 'Welcome' })).toBeVisible();
    // The saved-theme script ran (allowed by its hash) and showed the page; the page's own <style> holds.
    expect(await page.evaluate(() => document.documentElement.dataset['prerender'])).toBe('on');
    await expect(page.locator('#launch')).toBeHidden();
    expect(await violations()).toEqual([]);
    release();
    await expect(page.locator('#root')).not.toHaveAttribute('data-prerendered');
    await expect(page.getByRole('heading', { level: 1, name: 'Welcome' })).toBeVisible();
    expect(await violations()).toEqual([]);
    expect(await inlineScriptRuns(page)).toBe(false);
  });
});

test.describe('with the service worker', () => {
  test('the page the service worker serves runs under the policy too @core @chromium-only', async ({
    page,
  }) => {
    const violations = await underPolicy(page);
    await page.goto('/styleguide');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // The reload really came from the worker (it handled the navigation), not the network.
    const workerStart = await page.evaluate(
      () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).workerStart,
    );
    expect(workerStart).toBeGreaterThan(0);
    expect(await violations()).toEqual([]);
    // The shell came from the worker's precache: the policy came with it, so an inline script is
    // refused (a page served without the headers would run it).
    expect(await inlineScriptRuns(page)).toBe(false);
  });
});
