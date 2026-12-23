import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, routeTodayReads, signIn } from './session';

// Depth & glow (DECISIONS 2026-12-23): the client screens fit a narrow phone, motion stops under
// reduced motion, and glass turns solid when less transparency is asked for.

test.use({ serviceWorkers: 'block' });

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const item = (id: string, type: string, title: string, order: number) => ({
  item_id: id,
  programme_id: 'p1',
  practice_id: `pr-${id}`,
  type,
  title_en: title,
  title_es: title,
  instructions_en: 'Slowly.',
  instructions_es: 'Despacio.',
  duration_min: 10,
  media_url: null,
  time_of_day: 'morning',
  sort_order: order,
  cadence: 'daily',
  status: order === 1 ? 'done' : null,
  rest_day: false,
});

/** A day with three practices (one done) and a client who has agreed to share health data. */
async function routeClient(page: Page) {
  await blockBackend(page);
  await routeTodayReads(page);
  await page.route(
    `${BACKEND}/rest/v1/rpc/todays_items`,
    json([
      item('a', 'meditation', 'Morning sit', 1),
      item('b', 'breathwork', 'Box breathing', 2),
      item('c', 'stretching', 'Hamstring stretch before bed', 3),
    ]),
  );
  await page.route(
    `${BACKEND}/rest/v1/current_consents*`,
    json([
      {
        kind: 'health_data',
        granted: true,
        policy_version: '2026-12',
        granted_at: '2026-12-01T09:00:00Z',
        withdrawn_at: null,
      },
    ]),
  );
}

const SCREENS = [
  ['/today', /^Good (morning|afternoon|evening), Ana$|^(Buenos días|Buenas tardes|Buenas noches), Ana$/],
  ['/week', /^Your week$|^Tu semana$/],
  ['/sessions', /^Sessions$|^Sesiones$/],
  ['/me', /^Me$|^Yo$/],
] as const;

test.describe('a narrow phone (360 px)', () => {
  test.use({ viewport: { width: 360, height: 780 } });
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await routeClient(page);
  });

  for (const lang of ['en', 'es'] as const) {
    for (const [path, heading] of SCREENS) {
      test(`${path} (${lang}) never scrolls sideways`, async ({ page }) => {
        await page.goto(`${path}?lang=${lang}`);
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        // Past the entrances, with whatever data arrives.
        await page.waitForTimeout(1200);
        const { scroll, inner } = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          inner: window.innerWidth,
        }));
        expect(scroll).toBeLessThanOrEqual(inner);
      });
    }
  }
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('Today: nothing is still moving once it has loaded', async ({ page }) => {
    await signIn(page);
    await routeClient(page);
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('.practice', { hasText: 'Box breathing' })).toBeVisible();
    await page.waitForTimeout(1500);
    const running = await page.evaluate(
      () => document.getAnimations().filter((a) => a.playState === 'running').length,
    );
    expect(running).toBe(0);
  });

  test('sign-in: the atom mark holds still', async ({ page }) => {
    await blockBackend(page);
    await page.goto('/join');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForTimeout(1500);
    const running = await page.evaluate(
      () => document.getAnimations().filter((a) => a.playState === 'running').length,
    );
    expect(running).toBe(0);
  });
});

// Tagged @chromium-only: only Chromium's DevTools protocol can emulate prefers-reduced-transparency
// and forced colours (docs/TESTING.md).
test.describe('glass turns solid @chromium-only', () => {
  async function emulate(page: Page, features: { name: string; value: string }[]) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features });
  }
  const tabBar = (page: Page) =>
    page.locator('.tabbar').evaluate((el) => {
      const style = getComputedStyle(el);
      return { background: style.backgroundColor, blur: style.backdropFilter };
    });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await routeClient(page);
  });

  test('by default the tab bar is frosted glass', async ({ page }) => {
    await page.goto('/today');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    const { background, blur } = await tabBar(page);
    expect(blur).toContain('blur');
    expect(background).not.toMatch(/^rgb\(/);
  });

  test('asking for less transparency makes the tab bar opaque, with nothing blurred', async ({ page }) => {
    await emulate(page, [{ name: 'prefers-reduced-transparency', value: 'reduce' }]);
    await page.goto('/today');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(
      true,
    );
    const { background, blur } = await tabBar(page);
    expect(blur).toBe('none');
    // Opaque: rgb(), or a colour with alpha 1.
    expect(background).toMatch(/^rgb\(|^color\(srgb [\d.]+ [\d.]+ [\d.]+\)$|^oklab\([^/]+\)$/);
  });

  test('forced colours draw the tab bar on the system canvas, with nothing blurred', async ({ page }) => {
    await emulate(page, [{ name: 'forced-colors', value: 'active' }]);
    await page.goto('/today');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    const { blur } = await tabBar(page);
    expect(blur).toBe('none');
  });
});
