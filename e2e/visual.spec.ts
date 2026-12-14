import { expect, test, type Page } from '@playwright/test';

// Visual regression (brief §19). Baselines live in e2e/__baselines__/ (protected) and are rendered
// only on GitHub's Linux runners by .github/workflows/baselines.yml, then accepted by the coach with
// the `update-baselines` label (docs/TESTING.md). Fonts must be loaded before any capture.
async function ready(page: Page, path: string, scheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

for (const scheme of ['light', 'dark'] as const) {
  test(`/today looks right in ${scheme} mode @visual @core`, async ({ page }) => {
    await ready(page, '/today?lang=en', scheme);
    await expect(page).toHaveScreenshot(`today-${scheme}.png`, { fullPage: true });
  });
}

// The styleguide shows both themes side by side; one capture per section and theme keeps each
// image small and each diff readable.
const SECTIONS = ['palette', 'tints', 'type', 'glyphs', 'orbit', 'buttons', 'fields', 'practices', 'states'];

for (const theme of ['light', 'dark'] as const) {
  test(`/styleguide ${theme} sections look right @visual @core`, async ({ page }) => {
    await ready(page, '/styleguide?lang=en', 'light');
    const sections = page.getByTestId(`styleguide-${theme}`).locator('section');
    await expect(sections).toHaveCount(SECTIONS.length);
    for (const [i, name] of SECTIONS.entries()) {
      await expect.soft(sections.nth(i)).toHaveScreenshot(`styleguide-${theme}-${name}.png`);
    }
  });
}
