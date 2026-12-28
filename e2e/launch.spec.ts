import { expect, test, type Page } from '@playwright/test';
import { QUOTES, quoteFor, type Quote } from '../src/shared/quotes';
import { blockBackend, signIn } from './session';

// The launch screen and the quote of the day (DECISIONS 2026-12-28, launch): painted with the first
// frame and gone once the first screen is up; in the installed app, the first open of each day holds
// the day's fact under the logo for a few seconds, or until a tap or a key.

test.use({ serviceWorkers: 'block' });

const DAY = new Date('2027-01-05T08:30:00');
const NEXT_DAY = new Date('2027-01-06T07:10:00');

/** Running as the installed app: `display-mode: standalone`. */
async function installed(page: Page) {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q: string) =>
      q === '(display-mode: standalone)'
        ? ({
            matches: true,
            media: q,
            onchange: null,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
            dispatchEvent: () => false,
          } as unknown as MediaQueryList)
        : real(q);
  });
}

const launch = (page: Page) => page.locator('#launch');
const quote = (page: Page) => page.locator('#launch .launch-quote');
const today = (page: Page) => page.getByRole('heading', { level: 1 });

test.describe('Launch screen @core', () => {
  test.beforeEach(async ({ page }) => {
    await blockBackend(page);
  });

  test('in a browser tab it leaves as soon as Today is up, with no quote', async ({ page }) => {
    await signIn(page);
    await page.clock.install({ time: DAY });
    await page.goto('/today');
    await expect(today(page)).toBeVisible();
    await expect(launch(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('grw-quote-day'))).toBeNull();
  });

  test('signed out it leaves for sign-in too', async ({ page }) => {
    await installed(page);
    await page.goto('/join');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(launch(page)).toHaveCount(0);
  });

  test('the installed app shows the day’s quote once, until a tap', async ({ page }) => {
    await installed(page);
    await signIn(page);
    await page.clock.install({ time: DAY });
    await page.goto('/today');
    await expect(quote(page)).toHaveText(quoteFor('2027-01-05').en);
    await expect(launch(page)).toBeVisible();
    // It holds while Today loads beneath it.
    await page.clock.runFor(2000);
    await expect(launch(page)).toBeVisible();
    await page.mouse.click(40, 40);
    await expect(launch(page)).toHaveCount(0);
    await expect(today(page)).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('grw-quote-day'))).toBe('2027-01-05');

    // Opened again the same day: straight in.
    await page.reload();
    await expect(today(page)).toBeVisible();
    await expect(launch(page)).toHaveCount(0);
  });

  test('it goes by itself after one breath, and a new day brings a new quote', async ({ page }) => {
    await installed(page);
    await signIn(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-quote-day', '2027-01-05');
    });
    await page.clock.install({ time: NEXT_DAY });
    await page.goto('/week');
    const line = quoteFor('2027-01-06').en;
    expect(line).not.toBe(quoteFor('2027-01-05').en);
    await expect(quote(page)).toHaveText(line);
    // Beneath the finding, its source.
    await expect(page.locator('#launch .launch-cite')).toHaveText(quoteFor('2027-01-06').source);
    // Long enough to read a finding and its source unhurried (QUOTE_HOLD_MS), then it goes by itself.
    await page.clock.runFor(7000);
    await expect(launch(page)).toHaveCount(1);
    await page.clock.runFor(1100);
    await expect(launch(page)).toHaveCount(0);
  });

  test('a key ends it too, and the quote is in the app’s language', async ({ page }) => {
    await installed(page);
    await signIn(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await page.clock.install({ time: DAY });
    await page.goto('/today');
    await expect(quote(page)).toHaveText(quoteFor('2027-01-05').es);
    await page.keyboard.press('Space');
    await expect(launch(page)).toHaveCount(0);
  });

  test('not before onboarding is done, and never on the coach’s pages', async ({ page }) => {
    await installed(page);
    await signIn(page, { onboarded: false });
    await page.clock.install({ time: DAY });
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(launch(page)).toHaveCount(0);
    await page.goto('/coach');
    await expect(launch(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('grw-quote-day'))).toBeNull();
  });
});

test.describe('Launch screen: when not to show the quote', () => {
  test.beforeEach(async ({ page }) => {
    await blockBackend(page);
    await installed(page);
    await signIn(page);
    await page.clock.install({ time: DAY });
  });

  test('never on the coach’s pages, even for an onboarded account', async ({ page }) => {
    await page.goto('/coach');
    await expect(launch(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('grw-quote-day'))).toBeNull();
  });

  test('a reload in the same window (an update, Try again) is not an open', async ({ page }) => {
    await page.goto('/today');
    await expect(quote(page)).toHaveText(quoteFor('2027-01-05').en);
    await page.keyboard.press('Escape');
    await expect(launch(page)).toHaveCount(0);
    // Even across midnight: a full load mid-use shows no quote over what was tapped.
    await page.evaluate(() => {
      localStorage.setItem('grw-quote-day', '2027-01-04');
    });
    await page.reload();
    await expect(today(page)).toBeVisible();
    await expect(launch(page)).toHaveCount(0);
  });
});

test.describe('Launch screen under reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('the quote simply shows, still, and goes on a tap', async ({ page }) => {
    await blockBackend(page);
    await installed(page);
    await signIn(page);
    await page.clock.install({ time: DAY });
    await page.goto('/today');
    const line = page.locator('#launch .launch-quote-text');
    await expect(line).toHaveText(quoteFor('2027-01-05').en);
    expect(await line.evaluate((el) => getComputedStyle(el).translate)).toBe('none');
    // No rise at all, not even one of no length.
    expect(await line.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    await page.mouse.click(40, 40);
    await expect(launch(page)).toHaveCount(0);
  });
});

test.describe('Launch screen on a touch screen @core', () => {
  test.use({ hasTouch: true });

  test('the tap that ends the quote reaches nothing beneath it', async ({ page }) => {
    await blockBackend(page);
    await installed(page);
    await signIn(page);
    await page.clock.install({ time: DAY });
    await page.goto('/today');
    await expect(quote(page)).toHaveText(quoteFor('2027-01-05').en);
    // Right where the Week tab sits under the quote.
    const week = page.getByRole('link', { name: 'Week' });
    const box = await week.boundingBox();
    if (!box) throw new Error('no Week tab');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(launch(page)).toHaveCount(0);
    await page.clock.runFor(1000);
    await expect(page).toHaveURL(/\/today$/);
  });
});

test.describe('Launch screen before the app’s script', () => {
  test('is painted at once, in the theme saved on this device', async ({ page }) => {
    await blockBackend(page);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ theme: 'dark' }));
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/today', { waitUntil: 'commit' });
    await expect(launch(page)).toBeAttached();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    release();
    await expect(today(page).or(page.getByRole('heading', { level: 1 }))).toBeVisible();
  });
});

test.describe('Launch screen: the longest findings fit the smallest phone', () => {
  test.beforeEach(async ({ page }) => {
    await blockBackend(page);
  });

  /** The day in January 2027 that brings this fact. */
  const dayOf = (q: Quote) => {
    for (let d = 1; d <= 31; d += 1) {
      const day = `2027-01-${String(d).padStart(2, '0')}`;
      if (quoteFor(day) === q) return day;
    }
    throw new Error('not in January');
  };
  const longest = (lang: 'en' | 'es') =>
    [...QUOTES].sort((a, b) => b[lang].length - a[lang].length).slice(0, 3);

  for (const lang of ['en', 'es'] as const) {
    for (const [rank, q] of longest(lang).entries()) {
      test(`in ${lang}, the ${String(rank + 1)}. longest finding and its source end on screen, under the hero`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await installed(page);
        await signIn(page);
        await page.addInitScript((locale) => {
          localStorage.setItem('grw-prefs', JSON.stringify({ locale }));
        }, lang);
        await page.clock.install({ time: new Date(`${dayOf(q)}T08:30:00`) });
        await page.goto('/today');
        await expect(quote(page)).toHaveText(q[lang]);
        await page.clock.runFor(2500);
        const finding = page.locator('#launch .launch-quote');
        const [hero, words, cite] = await Promise.all([
          page.locator('#launch .launch-hero').evaluate((el) => el.getBoundingClientRect().bottom),
          finding.evaluate((el) => ({
            top: el.getBoundingClientRect().top,
            lines: Math.round(
              el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
            ),
          })),
          page.locator('#launch .launch-cite').evaluate((el) => el.getBoundingClientRect().bottom),
        ]);
        expect(words.top).toBeGreaterThanOrEqual(hero);
        expect(words.lines).toBeLessThanOrEqual(4);
        expect(cite).toBeLessThanOrEqual(568);
      });
    }
  }
});
