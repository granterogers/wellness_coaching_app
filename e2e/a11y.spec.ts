import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import thresholds from '../quality/thresholds.json' with { type: 'json' };
import { signIn } from './session';

// The styleguide renders every component in every state, light and dark side by side, so one
// axe pass per language covers the whole design system (docs/design-direction.md).
async function violations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const serious = results.violations.filter((v) => v.impact === 'serious');
  const critical = results.violations.filter((v) => v.impact === 'critical');
  const describe = (vs: typeof results.violations) =>
    vs.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`);
  return { serious: describe(serious), critical: describe(critical) };
}

for (const lang of ['en', 'es'] as const) {
  test(`/styleguide (${lang}) has no serious or critical axe violations @core`, async ({ page }) => {
    await page.goto(`/styleguide?lang=${lang}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    const { serious, critical } = await violations(page);
    expect(serious.length, serious.join('\n')).toBeLessThanOrEqual(thresholds.axe.maxSerious);
    expect(critical.length, critical.join('\n')).toBeLessThanOrEqual(thresholds.axe.maxCritical);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`/today in ${scheme} mode has no serious or critical axe violations @core`, async ({ page }) => {
    await signIn(page);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // The theme really switched, so the dark run never quietly re-tests the light theme.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(scheme);
    const { serious, critical } = await violations(page);
    expect(serious.length, serious.join('\n')).toBeLessThanOrEqual(thresholds.axe.maxSerious);
    expect(critical.length, critical.join('\n')).toBeLessThanOrEqual(thresholds.axe.maxCritical);
  });
}
