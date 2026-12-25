import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, signIn } from './session';

// A client whose coaching has ended, or whose invite was withdrawn, no longer uses the app: whatever
// they open, they see a farewell with their data to download and the account to delete (coach's
// decision, 2026-12-24). Coaching that is open, or that the app can't read, shows the app as before.

test.use({ serviceWorkers: 'block' });

const json =
  (body: unknown, status = 200) =>
  (route: Route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface Opts {
  locale?: string;
  /** How the links read answers: the statuses, an HTTP error, or the statuses after a delay. */
  links?: string[] | { status: number } | { after: number; statuses: string[] };
  onboarded?: boolean;
}

async function asClient(page: Page, { locale = 'en', links = ['ended'], onboarded = true }: Opts = {}) {
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, async (route) => {
    if (Array.isArray(links)) return json(links.map((status) => ({ status })))(route);
    if ('status' in links) return json({ message: 'unavailable' }, links.status)(route);
    await new Promise((r) => setTimeout(r, links.after));
    return json(links.statuses.map((status) => ({ status })))(route);
  });
  await page.route(
    `${BACKEND}/rest/v1/profiles*`,
    json({ full_name: 'Ana', locale, timezone: 'Europe/London', reminder_time: null }),
  );
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json({ reminders_enabled: false, theme: 'system' }),
  );
  // Never onboarded: no consent, no screening.
  await page.route(`${BACKEND}/rest/v1/current_consents*`, json([]));
  await page.route(`${BACKEND}/rest/v1/screenings*`, json([]));
  await signIn(page, { activated: onboarded, onboarded });
}

const farewell = (page: Page, name = 'Your coaching has ended') =>
  page.getByRole('heading', { level: 1, name });
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Main' });

test.describe('coaching that has ended @core', () => {
  test('every address shows the farewell, with no tabs, and the data still to download', async ({ page }) => {
    await asClient(page);
    for (const path of ['/today', '/week', '/sessions', '/me', '/welcome']) {
      await page.goto(path);
      await expect(farewell(page)).toBeVisible();
      await expect(farewell(page)).toBeFocused();
      await expect(tabs(page)).toHaveCount(0);
    }
    await expect(page.getByRole('button', { name: 'Download my data' })).toHaveClass(/btn-primary/);
    await expect(page.getByRole('button', { name: 'Delete my account' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  test('a slow answer never lets the app or onboarding show first', async ({ page }) => {
    // Never onboarded on this device, as a withdrawn invitee would be; the links answer late.
    await page.addInitScript(() => {
      const seen = new Set<string>();
      new MutationObserver(() => {
        if (document.querySelector('nav.tabbar')) seen.add('tabs');
        if (document.querySelector('main.welcome')) seen.add('welcome');
        (window as unknown as { seen: string[] }).seen = [...seen];
      }).observe(document, { childList: true, subtree: true });
    });
    await asClient(page, { links: { after: 1200, statuses: ['withdrawn'] }, onboarded: false });
    await page.goto('/today');
    await expect(farewell(page, 'This invitation is no longer open')).toBeVisible();
    await expect(page).toHaveURL(/\/today$/);
    expect(await page.evaluate(() => (window as unknown as { seen?: string[] }).seen ?? [])).toEqual([]);
  });

  test('an onboarded client with a slow answer never sees the app, nor starts its reads', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const seen = new Set<string>();
      new MutationObserver(() => {
        if (document.querySelector('nav.tabbar')) seen.add('tabs');
        (window as unknown as { seen: string[] }).seen = [...seen];
      }).observe(document, { childList: true, subtree: true });
    });
    const asked: string[] = [];
    page.on('request', (r) => {
      if (/\/rest\/v1\/(rpc\/todays_items|rpc\/supplement_days|programmes)/.test(r.url()))
        asked.push(r.url());
    });
    await asClient(page, { links: { after: 800, statuses: ['ended'] } });
    await page.goto('/today');
    await expect(farewell(page)).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { seen?: string[] }).seen ?? [])).toEqual([]);
    expect(asked).toEqual([]);
  });

  test('a withdrawn invite says so', async ({ page }) => {
    await asClient(page, { links: ['withdrawn'] });
    await page.goto('/today');
    await expect(farewell(page, 'This invitation is no longer open')).toBeVisible();
    await expect(
      page.getByText('If that’s a surprise, get in touch with your coach.', { exact: false }),
    ).toBeVisible();
  });

  test('the farewell speaks the client’s language', async ({ page }) => {
    await asClient(page, { locale: 'es' });
    await page.goto('/today');
    await expect(page.getByRole('button', { name: 'Descargar mis datos' })).toBeVisible();
    await expect(farewell(page, 'Tu coaching ha terminado')).toBeVisible();
  });

  test('coaching still open with another coach keeps the app', async ({ page }) => {
    await asClient(page, { links: ['ended', 'active'] });
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Me' })).toBeVisible();
    await expect(tabs(page)).toBeVisible();
  });

  test('a failed read keeps the app (never a lock-out)', async ({ page }) => {
    await asClient(page, { links: { status: 500 } });
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Me' })).toBeVisible();
    await expect(tabs(page)).toBeVisible();
  });

  test('no link at all keeps the app', async ({ page }) => {
    await asClient(page, { links: [] });
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Me' })).toBeVisible();
    await expect(tabs(page)).toBeVisible();
  });
});
