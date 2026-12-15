import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { signIn } from './session';

test.describe('styleguide and themes @core', () => {
  test('/styleguide renders both panels, has no serious axe violations and loads no coach code', async ({
    page,
  }) => {
    const scripts: string[] = [];
    page.on('request', (r) => {
      if (r.resourceType() === 'script') scripts.push(r.url());
    });
    await page.goto('/styleguide');
    for (const theme of ['light', 'dark']) {
      const panel = page.getByTestId(`styleguide-${theme}`);
      await expect(panel.getByRole('img').first()).toBeVisible();
      await expect(panel.getByRole('group', { name: /mood|ánimo/i })).toBeVisible();
    }
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
    await page.waitForLoadState('networkidle');
    expect(scripts.filter((u) => /Coach/i.test(u))).toEqual([]);
  });

  test('a radio group on /styleguide moves with the arrow keys', async ({ page }) => {
    await page.goto('/styleguide');
    const group = page.getByTestId('styleguide-light').getByRole('group', { name: /mood|ánimo/i });
    const radios = group.getByRole('radio');
    await radios.nth(2).focus();
    await expect(radios.nth(2)).toBeChecked();
    await page.keyboard.press('ArrowRight');
    await expect(radios.nth(3)).toBeChecked();
    await expect(radios.nth(3)).toBeFocused();
  });

  test('/today follows a dark device', async ({ page }) => {
    await signIn(page);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const light = await bg();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(bg).not.toBe(light);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  });

  test('<html lang> follows the language the app opens in', async ({ page }) => {
    await signIn(page);
    await page.goto('/today?lang=es');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await page.goto('/today?lang=en');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});
