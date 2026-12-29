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

// Two of these run in Chromium's @core set on pull requests (whose one job is near its time limit);
// WebKit runs them all there, with an Android browser's user agent, and releases run them all.
test.describe('sign-in, drawn ahead', () => {
  test.use({ userAgent: ANDROID_CHROME, locale: 'en-GB' });

  test.beforeEach(async ({ page }) => {
    await blockBackend(page);
    await page.route(`${BACKEND}/auth/v1/otp*`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
    );
  });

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
    // Enter before the app is in: held, so the page doesn't reload and lose the address.
    await email.press('Enter');
    await expect(page).toHaveURL(/\/join$/);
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
    await expect(
      page.getByText('If you’ve been invited, a code is on its way to ana@example.com.'),
    ).toBeVisible();
    expect(seen).toEqual([]);
  });

  test('has an invite’s address in the field from the first paint', async ({ page }) => {
    await holdScript(page);
    await page.goto('/join#email=Ana%40Example.com', { waitUntil: 'commit' });
    await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue('ana@example.com');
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
