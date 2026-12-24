import { expect, test, type Route } from '@playwright/test';
import { BACKEND, blockBackend, signIn } from './session';

// A client whose coaching has ended, or whose invite was withdrawn, no longer uses the app: whatever
// they open, they see a farewell with their data to download and the account to delete (coach's
// decision, 2026-12-24). Coaching that is open shows the app as before.

test.use({ serviceWorkers: 'block' });

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function asClient(page: Parameters<typeof signIn>[0], statuses: string[], locale = 'en') {
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(statuses.map((status) => ({ status }))));
  await page.route(
    `${BACKEND}/rest/v1/profiles*`,
    json({ full_name: 'Ana', locale, timezone: 'Europe/London', reminder_time: null }),
  );
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json({ reminders_enabled: false, theme: 'system' }),
  );
  await page.route(`${BACKEND}/rest/v1/consents*`, json([]));
  await signIn(page);
}

test.describe('coaching that has ended @core', () => {
  test('every address shows the farewell, with no tabs, and the data still to download', async ({ page }) => {
    await asClient(page, ['ended']);
    for (const path of ['/today', '/week', '/sessions', '/me']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: 'Your coaching has ended' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
    }
    await expect(page.getByRole('button', { name: 'Download my data' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete my account' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  test('a withdrawn invite says so', async ({ page }) => {
    await asClient(page, ['withdrawn']);
    await page.goto('/today');
    await expect(
      page.getByRole('heading', { level: 1, name: 'This invitation is no longer open' }),
    ).toBeVisible();
    await expect(page.getByText('If that’s a surprise, let Grant know.', { exact: false })).toBeVisible();
  });

  test('the farewell speaks the client’s language', async ({ page }) => {
    await asClient(page, ['ended'], 'es');
    await page.goto('/today?lang=es');
    await expect(page.getByRole('heading', { level: 1, name: 'Tu coaching ha terminado' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Descargar mis datos' })).toBeVisible();
  });

  test('coaching still open with another coach keeps the app', async ({ page }) => {
    await asClient(page, ['ended', 'active']);
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Me' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  });
});
