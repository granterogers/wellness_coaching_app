import { expect, test, type Page } from '@playwright/test';
import { BACKEND, blockBackend, signIn } from './session';

// Sign-in arrives drawn (DECISIONS 2026-12-29): /join is served as join.html, the build's drawing of
// the app's first render there, shown with the first paint where the saved-theme script finds it
// right for the device, and adopted in place by the app once its script is in. Elsewhere (an iPhone,
// Spanish, signed in) the page stays hidden and the app draws it, as before. With no service worker:
// a first visit, which is when it matters.

test.use({ serviceWorkers: 'block' });

const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
/** The app's own script, and every chunk it loads. */
const APP_SCRIPT = /\/assets\/.+\.js$/;

/** Holds the app's script until the returned function is called. */
async function holdScript(page: Page): Promise<() => void> {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(APP_SCRIPT, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

/** What the page reports going wrong (a hydration mismatch is one), apart from the blocked back end. */
function problems(page: Page): string[] {
  const seen: string[] = [];
  page.on('pageerror', (e) => seen.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) seen.push(m.text());
  });
  return seen;
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });

// Three of these run in Chromium's @core set on pull requests (whose one job is near its time limit);
// WebKit runs all but one there, with an Android browser's user agent, and releases run them all.
test.describe('sign-in, drawn ahead', () => {
  test.use({ userAgent: ANDROID_CHROME, locale: 'en-GB' });

  /** The code requests sent (each with the address asked for). */
  let codes: string[];
  test.beforeEach(async ({ page }) => {
    codes = [];
    await blockBackend(page);
    await page.route(`${BACKEND}/auth/v1/otp*`, (route) => {
      codes.push((route.request().postDataJSON() as { email?: string }).email ?? '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
  });
  const onItsWay = (page: Page, address: string) =>
    page.getByText(`If you’ve been invited, a code is on its way to ${address}.`);

  test('@core is on screen before any of the app’s script has run, with no launch screen over it', async ({
    page,
  }) => {
    await holdScript(page);
    await page.goto('/join', { waitUntil: 'commit' });
    await expect(heading(page)).toHaveText('Welcome');
    await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send me a code' })).toBeVisible();
    await expect(page.locator('#launch')).toBeHidden();
  });

  test('@core is taken over in place: nothing redrawn, what was typed kept, nothing reported', async ({
    page,
  }) => {
    const seen = problems(page);
    const release = await holdScript(page);
    await page.goto('/join', { waitUntil: 'commit' });
    const email = page.getByRole('textbox', { name: 'Email' });
    await email.fill('Ana@Example.com');
    // Marks the drawn nodes, to tell them apart from any the app might draw in their place.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('#root h1, #root input, #root .hero')) {
        el.setAttribute('data-test-drawn', '');
      }
    });
    release();
    await expect(page.locator('#root')).not.toHaveAttribute('data-prerendered');
    await expect(page.locator('#launch')).toHaveCount(0);
    await expect(page.locator('#root h1[data-test-drawn]')).toHaveText('Welcome');
    await expect(page.locator('#root .hero[data-test-drawn]')).toHaveCount(1);
    await expect(email).toHaveAttribute('data-test-drawn');
    await expect(email).toHaveValue('Ana@Example.com');

    await page.getByRole('button', { name: 'Send me a code' }).click();
    await expect(onItsWay(page, 'ana@example.com')).toBeVisible();
    expect(codes).toEqual(['ana@example.com']);
    expect(seen).toEqual([]);
  });

  // Chromium only: Playwright's WebKit paints nothing (and runs no animation frame, which a click
  // waits for) while the app's script is still to come, on this page or any other, so nothing can be
  // tapped there before it arrives (docs/TESTING.md). Enter, below, runs everywhere.
  test('@core @chromium-only sends a code asked for before the app arrived once it does, once, with no second tap', async ({
    page,
  }) => {
    const release = await holdScript(page);
    await page.goto('/join', { waitUntil: 'commit' });
    const email = page.getByRole('textbox', { name: 'Email' });
    await email.fill('ana@example.com');
    const send = page.getByRole('button', { name: 'Send me a code' });
    await send.click();
    // Held, not lost, and the page doesn't reload: the button says it's on it.
    await expect(send).toHaveAttribute('aria-busy', 'true');
    await expect(page).toHaveURL(/\/join$/);
    await send.click(); // an impatient second tap is the same request
    expect(codes).toEqual([]);
    release();
    await expect(onItsWay(page, 'ana@example.com')).toBeVisible();
    expect(codes).toEqual(['ana@example.com']);
  });

  test('sends what was typed when Enter was pressed before the app arrived', async ({ page }) => {
    const release = await holdScript(page);
    await page.goto('/join', { waitUntil: 'commit' });
    const email = page.getByRole('textbox', { name: 'Email' });
    await email.fill('Ana@Example.com');
    await email.press('Enter');
    await expect(page).toHaveURL(/\/join$/);
    release();
    await expect(onItsWay(page, 'ana@example.com')).toBeVisible();
    expect(codes).toEqual(['ana@example.com']);
  });

  test('has an invite’s address in the field from the first paint, still there once the app has it', async ({
    page,
  }) => {
    const release = await holdScript(page);
    await page.goto('/join#email=Ana%40Example.com', { waitUntil: 'commit' });
    const email = page.getByRole('textbox', { name: 'Email' });
    await expect(email).toHaveValue('ana@example.com');
    release();
    await expect(page.locator('#root')).not.toHaveAttribute('data-prerendered');
    await expect(email).toHaveValue('ana@example.com');
    await page.getByRole('button', { name: 'Send me a code' }).click();
    await expect(onItsWay(page, 'ana@example.com')).toBeVisible();
    expect(codes).toEqual(['ana@example.com']);
  });

  test('says so calmly, and offers a reload, if the app’s script can’t load', async ({ page }) => {
    await page.route(/\/assets\/index-[\w-]+\.js$/, (route) => route.abort('internetdisconnected'));
    await page.goto('/join');
    const notice = page.getByRole('alert').filter({ hasText: 'Sign-in didn’t finish loading' });
    await expect(notice).toHaveText('Sign-in didn’t finish loading. Check your connection and try again.');
    await expect(page.getByRole('button', { name: 'Send me a code' })).toBeDisabled();
    await expect(page.locator('#launch')).toBeHidden();
    // Try again reloads: with the script back, the app draws sign-in afresh and it works.
    await page.unroute(/\/assets\/index-[\w-]+\.js$/);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.locator('#root')).not.toHaveAttribute('data-prerendered');
    await page.getByRole('textbox', { name: 'Email' }).fill('ana@example.com');
    await page.getByRole('button', { name: 'Send me a code' }).click();
    await expect(onItsWay(page, 'ana@example.com')).toBeVisible();
  });

  test('shows the right page even if the styles can’t load', async ({ page }) => {
    await page.route(/\/assets\/.+\.css$/, (route) => route.abort('internetdisconnected'));
    await holdScript(page);
    await page.goto('/join', { waitUntil: 'commit' });
    await expect(heading(page)).toHaveText('Welcome');
    await expect(page.locator('#launch')).toBeHidden();
  });

  test('stays hidden before any script runs where it isn’t this device’s page (Spanish), styles or not', async ({
    page,
  }) => {
    await page.route(/\/assets\/.+\.css$/, (route) => route.abort('internetdisconnected'));
    const release = await holdScript(page);
    await page.goto('/join?lang=es', { waitUntil: 'commit' });
    await expect(page.locator('#root')).toBeAttached();
    await expect(page.locator('#root')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.dataset['prerender'])).toBe('off');
    release();
    await expect(heading(page)).toHaveText('Te damos la bienvenida');
  });

  test('is left to the app where it isn’t this device’s page: Spanish, or signed in', async ({ page }) => {
    await page.goto('/join?lang=es');
    await expect(heading(page)).toHaveText('Te damos la bienvenida');
    await expect(page.locator('#root')).not.toHaveAttribute('data-prerendered');
    await expect(page.getByText('Welcome', { exact: true })).toHaveCount(0);

    await signIn(page);
    await page.goto('/join');
    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByText('Send me a code')).toHaveCount(0);
  });

  test('stays out of the service worker’s copy, so pages it controls keep the app shell', async ({
    request,
  }) => {
    const worker = await (await request.get('/sw.js')).text();
    expect(worker).toContain('index.html');
    expect(worker).not.toContain('join.html');
  });
});

test.describe('sign-in on an iPhone Safari tab', () => {
  test.use({ userAgent: IPHONE_SAFARI, locale: 'en-GB' });

  test('waits for the app, behind the launch screen, which starts with the install guide', async ({
    page,
  }) => {
    await blockBackend(page);
    const release = await holdScript(page);
    await page.goto('/join', { waitUntil: 'commit' });
    await expect(page.locator('#launch')).toBeAttached();
    await expect(page.locator('#root')).toBeHidden();
    release();
    await expect(heading(page)).toHaveText('First, add the app to your Home Screen');
  });
});
