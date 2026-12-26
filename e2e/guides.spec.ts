import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { routeGuided } from './guided';
import { signIn } from './session';

// Guided practices on Today (DECISIONS 2026-12-26): the card opens the practice and the round tick
// logs it (option B); day or night is said in words; Start opens it with its pacer running; the
// sheet shows the drawing, why it helps and the research; a recording downloads once through
// practice-audio-url and plays from the device after that. Every call is routed.

test.use({ serviceWorkers: 'block' });

const practice = (page: Page, title: string) => page.locator('.practice', { hasText: title });

test.describe('guided practices @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('the card says day or night in words, opens the practice, and the tick only logs it', async ({
    page,
  }) => {
    const asked = await routeGuided(page);
    await page.goto('/today');
    // Day or night leads the line; the planned time goes when it only says the same again.
    await expect(practice(page, 'Box breathing')).toContainText('Daytime · 2 minutes');
    await expect(practice(page, 'Box breathing')).not.toContainText('Morning');
    await expect(practice(page, 'Yoga Nidra')).toContainText('Night-time');
    await expect(practice(page, 'Easy walk')).not.toContainText(/Daytime|Night-time/);
    await expect(practice(page, 'Yoga Nidra').locator('[data-daypart="night"] svg')).toBeVisible();
    // Something to start only where there is something to start.
    await expect(page.getByRole('button', { name: 'Start Box breathing' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start Yoga Nidra' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start Easy walk' })).toHaveCount(0);

    // A press on the card sinks the whole card, and a tap opens it: the pacer (the picture itself,
    // so no drawing above it), why it helps, and the research.
    const open = page.locator('.practice-open', { hasText: 'Box breathing' });
    await open.hover();
    await page.mouse.down();
    await expect
      .poll(() => practice(page, 'Box breathing').evaluate((el) => getComputedStyle(el).scale))
      .toBe('0.97');
    await page.mouse.up();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(sheet.getByRole('region', { name: 'Breathing guide' })).toBeVisible();
    await expect(sheet.locator('[data-illustration]')).toHaveCount(0);
    await expect(sheet.getByRole('region', { name: 'Why it helps' })).toContainText(
      'Slow, even breathing can steady the heart rate.',
    );
    const study = sheet.getByRole('link', { name: 'Slow breathing and the heart (opens in a new tab)' });
    await expect(study).toHaveAttribute('href', 'https://example.test/study');
    await expect(study).toHaveAttribute('target', '_blank');
    // Opened, not started: the pacer waits.
    await expect(sheet.getByText('Breathe in 4 · Hold 4 · Breathe out 4 · Hold 4')).toBeVisible();
    expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
    // Scrolled to its end, the sheet ends with its last action, not screens of blank.
    await sheet.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(sheet.getByRole('button').last()).toBeInViewport();
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();
    expect(asked.ticks).toBe(0);

    // The tick logs it without opening it.
    const tick = page.getByRole('button', { name: 'Done: Easy walk' });
    await tick.click();
    await expect(tick).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog', { name: 'How do you feel?' })).toBeVisible();
    expect(asked.ticks).toBe(1);
  });

  test('Start opens a breathing practice with its pacer already running', async ({ page }) => {
    await routeGuided(page);
    await page.goto('/today');
    await page.getByRole('button', { name: 'Start Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(sheet.getByText('Breathe in', { exact: true })).toBeVisible();
    await expect(sheet.getByText('Breath 1 of 7')).toBeVisible();
    await expect(sheet.getByText('Hold', { exact: true })).toBeVisible({ timeout: 6000 });
    await sheet.getByRole('button', { name: 'Pause' }).click();
    await expect(sheet.getByRole('button', { name: /Carry on/ })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Start again' })).toBeVisible();
  });

  test('a recording downloads once, then plays from this device', async ({ page }) => {
    const asked = await routeGuided(page);
    await page.goto('/today');
    await page.locator('.practice-open', { hasText: 'Yoga Nidra' }).click();
    const sheet = page.getByRole('dialog', { name: 'Yoga Nidra' });
    await expect(sheet.locator('[data-illustration="lying-rest"]')).toBeVisible();
    await sheet.getByRole('button', { name: 'Listen: Yoga Nidra' }).click();
    // Playing, under the app's own controls: Pause, the track, and its length.
    await expect(sheet.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(sheet.getByRole('slider', { name: 'Where you are in the recording' })).toBeVisible();
    await expect(sheet.locator('.guide-time')).toContainText('0:03');
    expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
    expect(asked).toMatchObject({ signs: 1, downloads: 1 });
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();

    // Start: the same recording, from the device, with no new link and no new download.
    await page.getByRole('button', { name: 'Start Yoga Nidra' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Yoga Nidra' }).getByRole('button', { name: 'Pause' }),
    ).toBeVisible();
    expect(asked).toMatchObject({ signs: 1, downloads: 1 });
  });

  test('in Spanish, day or night and Start in Spanish', async ({ page }) => {
    await routeGuided(page);
    await page.goto('/today?lang=es');
    await expect(practice(page, 'Respiración cuadrada')).toContainText('De día · 2 minutos');
    await expect(practice(page, 'Yoga Nidra')).toContainText('De noche · 20 minutos');
    await expect(page.getByRole('button', { name: 'Hecho: Paseo tranquilo' })).toBeVisible();
    await page.getByRole('button', { name: /^Empezar Respiración cuadrada/ }).click();
    await expect(
      page
        .getByRole('dialog', { name: 'Respiración cuadrada' })
        .getByRole('region', { name: 'Guía de respiración' }),
    ).toBeVisible();
  });

  test("when the guides can't be read, Today still shows every practice, words only", async ({ page }) => {
    await routeGuided(page, { guides: false });
    await page.goto('/today');
    await expect(practice(page, 'Box breathing')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Done: Yoga Nidra' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Start / })).toHaveCount(0);
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(sheet).toContainText('Breathe in for four, hold for four.');
    await expect(sheet.locator('.illustration')).toHaveCount(0);
  });
});
