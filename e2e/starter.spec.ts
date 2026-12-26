import { expect, test, type Page } from '@playwright/test';
import {
  COACH_ID,
  coachSession,
  json,
  noSeriousAxeViolations,
  openSignedIn,
  routeCoach,
  type Factor,
} from './coach';
import { BACKEND } from './session';

// The starter set (DECISIONS 2026-12-26): techniques drafted from published research, each opened
// as a new practice for the coach to check and save as their own. Nothing is written until they save.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];

async function open(page: Page, path: string, rows: object[] = []) {
  const writes: unknown[] = [];
  await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/practices*`, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      await json(200, rows)(route);
      return;
    }
    writes.push(req.postDataJSON());
    await route.fulfill({ status: 201, body: '' });
  });
  await openSignedIn(page, coachSession('aal2', FACTORS), path);
  return writes;
}

test.describe('starter techniques', () => {
  test('@core lists the techniques by type, with why each helps and its studies', async ({ page }) => {
    const writes = await open(page, '/coach/library');
    await page.getByRole('link', { name: 'Starter techniques' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Starter techniques' })).toBeFocused();
    await expect(page.getByRole('heading', { level: 2, name: 'Breathwork' })).toBeVisible();
    const box = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: 'Box breathing' }) });
    await expect(box).toContainText('Respiración cuadrada');
    await expect(box).toContainText('Breathing guide 4-4-4-4');
    await box.getByText(/\d studies?/).click();
    const study = box.getByRole('link', { name: /Brief structured respiration practices/ });
    await expect(study).toHaveAttribute('href', 'https://pubmed.ncbi.nlm.nih.gov/36630953/');
    await expect(study).toHaveAttribute('target', '_blank');
    await expect(study).toHaveAttribute('rel', /noopener/);
    await noSeriousAxeViolations(page);
    expect(writes).toEqual([]);
  });

  test('a technique opens as a new practice, filled in, and saves as the coach’s own', async ({ page }) => {
    const writes = await open(page, '/coach/library/starter');
    await page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: 'Box breathing' }) })
      .getByRole('link', { name: 'Review and add' })
      .click();
    await expect(page).toHaveURL(/\/coach\/library\/new\?starter=box-breathing$/);
    await expect(page.getByText('From the starter techniques: check every part')).toBeVisible();
    await expect(page.getByRole('group', { name: 'English' }).getByLabel('Title')).toHaveValue(
      'Box breathing',
    );
    await expect(page.getByRole('radio', { name: 'Breathing guide' })).toBeChecked();
    await expect(page.getByLabel('Study 1: link')).toHaveValue('https://pubmed.ncbi.nlm.nih.gov/36630953/');
    expect(writes).toEqual([]);

    await page.getByRole('group', { name: 'English' }).getByLabel('Title').fill('Square breathing');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      coach_id: COACH_ID,
      type: 'breathwork',
      title_en: 'Square breathing',
      title_es: 'Respiración cuadrada',
      timer: 'breath',
      breath_pattern: [4, 4, 4, 4],
      illustration: 'box-breathing',
      is_template: false,
      audio_path: null,
    });
  });

  test('says when one with the same name is in the library already', async ({ page }) => {
    await open(page, '/coach/library/starter', [
      {
        id: 'p1',
        type: 'breathwork',
        title_en: 'Box breathing',
        title_es: 'Respiración cuadrada',
        instructions_en: '',
        instructions_es: '',
        duration_min: 5,
        media_url: null,
        is_template: false,
        archived_at: null,
        programme_items: [],
      },
    ]);
    const box = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: 'Box breathing' }) });
    await expect(box).toContainText('One with this name is in your library.');
    await expect(box.getByRole('link', { name: 'Review and add' })).toBeVisible();
  });

  test('an unknown technique opens a blank new practice', async ({ page }) => {
    await open(page, '/coach/library/new?starter=nothing');
    await expect(page.getByRole('heading', { level: 1, name: 'New practice' })).toBeVisible();
    await expect(page.getByText('From the starter techniques')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'English' }).getByLabel('Title')).toHaveValue('');
  });

  test('in Spanish, by the Spanish titles and words', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await open(page, '/coach/library/starter');
    await expect(page.getByRole('heading', { level: 1, name: 'Técnicas para empezar' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Respiración cuadrada' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Revisar y añadir' }).first()).toBeVisible();
  });

  test('fits a phone without scrolling sideways, in both languages', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const locale of ['en', 'es']) {
      await page.addInitScript((l) => {
        localStorage.setItem('grw-prefs', JSON.stringify({ locale: l }));
      }, locale);
      await open(page, '/coach/library/starter');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width).toBeLessThanOrEqual(390);
    }
  });
});
