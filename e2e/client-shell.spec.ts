import { expect, test } from '@playwright/test';
import { signIn } from './session';

// The client app's bottom tabs (brief §8): Today · Week · Sessions · Me.
test.describe('client tabs @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('each tab opens its screen and is marked as the current page', async ({ page }) => {
    await page.goto('/today');
    const tabs = page.getByRole('navigation', { name: 'Main' });
    await expect(tabs.getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page');

    for (const [name, path, heading] of [
      ['Week', '/week', 'Your week'],
      ['Sessions', '/sessions', 'Sessions'],
      ['Me', '/me', 'Me'],
    ] as const) {
      await tabs.getByRole('link', { name }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(tabs.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    }
  });

  test('each tab is at least a comfortable tap size', async ({ page }) => {
    await page.goto('/today');
    for (const link of await page.getByRole('navigation', { name: 'Main' }).getByRole('link').all()) {
      const box = await link.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe('client tabs, signed out @core', () => {
  test('every tab sends the visitor to sign in', async ({ page }) => {
    for (const path of ['/week', '/sessions', '/me']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/join/);
    }
  });
});
