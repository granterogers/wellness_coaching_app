import { expect, test, type Page, type Route } from '@playwright/test';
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

// The coach's practice library (brief §10) over routed rows: practices by type in both languages,
// templates first, archived apart; adding (from a template too), editing, archiving and deleting.
// What the coach may write is RLS's and the guards' business (pgTAP 020 and the fuzz); here the
// page's reading of their answers, including the refusals it names.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];

type Row = {
  id: string;
  type: string;
  title_en: string;
  title_es: string;
  instructions_en: string;
  instructions_es: string;
  duration_min: number;
  media_url: string | null;
  is_template: boolean;
  archived_at: string | null;
  programme_items: { programmes: { status: string } | null }[];
};

const row = (id: string, over: Partial<Row>): Row => ({
  id,
  type: 'yoga',
  title_en: id,
  title_es: id,
  instructions_en: '',
  instructions_es: '',
  duration_min: 10,
  media_url: null,
  is_template: false,
  archived_at: null,
  programme_items: [],
  ...over,
});

const ROWS: Row[] = [
  row('p-sun', { title_en: 'Sun salutation', title_es: 'Saludo al sol', duration_min: 15 }),
  row('p-warrior', {
    title_en: 'Warrior flow',
    title_es: 'Secuencia del guerrero',
    is_template: true,
    duration_min: 20,
    instructions_en: 'Move with the breath.',
    instructions_es: 'Muévete con la respiración.',
    media_url: 'https://example.com/warrior',
  }),
  row('p-box', {
    type: 'breathwork',
    title_en: 'Box breathing',
    title_es: 'Respiración cuadrada',
    duration_min: 5,
    // In a started programme: type and length are fixed.
    programme_items: [{ programmes: { status: 'active' } }],
  }),
  row('p-draft', {
    type: 'mobility',
    title_en: 'Hip circles',
    title_es: 'Círculos de cadera',
    // Only in a draft: editable, but not deletable.
    programme_items: [{ programmes: { status: 'draft' } }],
  }),
  row('p-old', {
    type: 'meditation',
    title_en: 'Body scan',
    title_es: 'Escaneo corporal',
    archived_at: '2026-11-01T09:00:00Z',
  }),
];

type Writes = { method: string; url: URL; body: unknown }[];

/**
 * Routes `practices`: GET answers the rows (or `loads` in turn), writes are recorded and answered
 * with `answer` (a PostgREST error code, or ok), changing the rows as the database would.
 */
async function routeLibrary(
  page: Page,
  { rows = ROWS, loads = [] as number[], answer = null as string | null } = {},
) {
  const state = { rows: rows.map((r) => ({ ...r })), writes: [] as Writes, loads: [...loads] };
  const counted = (route: Route, count: number) =>
    route.fulfill({
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'content-range',
        'content-range': `*/${String(count)}`,
      },
    });
  await page.route(`${BACKEND}/rest/v1/practices*`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method === 'GET') {
      const load = state.loads.shift() ?? 200;
      if (load !== 200) {
        await json(load, { message: 'unavailable' })(route);
        return;
      }
      await json(200, state.rows)(route);
      return;
    }
    const body: unknown = method === 'DELETE' ? null : req.postDataJSON();
    state.writes.push({ method, url, body });
    if (answer !== null) {
      await json(answer === '23503' ? 409 : 400, { code: answer, message: 'refused' })(route);
      return;
    }
    const id = url.searchParams.get('id')?.replace('eq.', '') ?? '';
    if (method === 'POST') {
      const made = row('p-new', body as Partial<Row>);
      state.rows.push(made);
      await json(201, { id: made.id })(route);
    } else if (method === 'PATCH') {
      const target = state.rows.find((r) => r.id === id);
      if (target) Object.assign(target, body);
      await counted(route, target ? 1 : 0);
    } else {
      const before = state.rows.length;
      state.rows = state.rows.filter((r) => r.id !== id);
      await counted(route, before - state.rows.length);
    }
  });
  return state;
}

async function open(page: Page, path = '/coach/library', options: Parameters<typeof routeLibrary>[1] = {}) {
  await routeCoach(page, { factors: FACTORS });
  const state = await routeLibrary(page, options);
  await openSignedIn(page, coachSession('aal2', FACTORS), path);
  return state;
}

const rowTitles = (page: Page) => page.locator('.library-group .library-title');

test.describe('practice library', () => {
  test('@core lists practices by type, templates first, with the other language beneath', async ({
    page,
  }) => {
    await open(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Practice library' })).toBeFocused();
    await expect(page.getByRole('link', { name: 'Library' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Yoga', 'Breathwork', 'Mobility']);
    await expect(rowTitles(page)).toHaveText([
      'Warrior flow',
      'Sun salutation',
      'Box breathing',
      'Hip circles',
    ]);
    const warrior = page.locator('.library-row').filter({ hasText: 'Warrior flow' });
    await expect(warrior).toContainText('Secuencia del guerrero');
    await expect(warrior).toContainText('Template');
    await expect(warrior).toContainText('20 MIN');
    // Archived practices wait behind their own disclosure.
    const archived = page.locator('.library-archived');
    await expect(archived.getByRole('link', { name: 'Body scan' })).toBeHidden();
    await archived.getByText('Archived (1)').click();
    await expect(archived.getByRole('link', { name: 'Body scan' })).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('the coach bar moves between clients and the library', async ({ page }) => {
    await open(page, '/coach');
    await expect(page.getByRole('link', { name: 'Clients' })).toHaveAttribute('aria-current', 'page');
    await page.getByRole('link', { name: 'Library' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Practice library' })).toBeFocused();
    await page.getByRole('link', { name: 'Clients' }).click();
    await expect(page).toHaveURL(/\/coach$/);
  });

  test('@core adds a practice in both languages, naming each missing field first', async ({ page }) => {
    const state = await open(page);
    await page.getByRole('link', { name: 'New practice' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'New practice' })).toBeFocused();
    await page.getByRole('button', { name: 'Save practice' }).click();
    // Nothing sent; the first field with a problem takes focus.
    await expect(page.getByLabel('Length in minutes')).toBeFocused();
    await expect(page.getByText('Fill this in.')).toHaveCount(3);
    expect(state.writes).toEqual([]);

    await page.getByLabel('Type').selectOption('breathwork');
    await page.getByLabel('Length in minutes').fill('7.5');
    await page.getByRole('group', { name: 'English' }).getByLabel('Title').fill('  Coherent breathing ');
    await page
      .getByRole('group', { name: 'English' })
      .getByLabel('Instructions')
      .fill('In for five, out for five.');
    await page.getByRole('group', { name: 'Español' }).getByLabel('Title').fill('Respiración coherente');
    await page.getByLabel('Link (optional)').fill('http://example.com');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByText('A whole number of minutes, from 1 to 240.')).toBeVisible();
    await expect(page.getByText('A link starting with https://, with no spaces.')).toBeVisible();
    expect(state.writes).toEqual([]);

    await page.getByLabel('Length in minutes').fill('6');
    await page.getByLabel('Link (optional)').fill('');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    await expect(page.getByRole('status').filter({ hasText: 'saved' })).toHaveText(
      '“Coherent breathing” saved.',
    );
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0]?.method).toBe('POST');
    expect(state.writes[0]?.body).toEqual({
      coach_id: COACH_ID,
      type: 'breathwork',
      title_en: 'Coherent breathing',
      title_es: 'Respiración coherente',
      instructions_en: 'In for five, out for five.',
      instructions_es: '',
      duration_min: 6,
      media_url: null,
      is_template: false,
    });
    await expect(rowTitles(page)).toContainText(['Coherent breathing']);
  });

  test('a new practice can start from a template, as the coach’s own', async ({ page }) => {
    const state = await open(page, '/coach/library/new');
    await page.getByLabel('Start from a template').selectOption({ label: 'Warrior flow' });
    const en = page.getByRole('group', { name: 'English' });
    await expect(en.getByLabel('Title')).toHaveValue('Warrior flow');
    await expect(en.getByLabel('Instructions')).toHaveValue('Move with the breath.');
    await expect(page.getByRole('group', { name: 'Español' }).getByLabel('Title')).toHaveValue(
      'Secuencia del guerrero',
    );
    await expect(page.getByLabel('Length in minutes')).toHaveValue('20');
    await expect(page.getByLabel('Template: a starting point for new practices')).not.toBeChecked();
    await en.getByLabel('Title').fill('Warrior flow, gentle');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.writes[0]?.body).toMatchObject({
      type: 'yoga',
      title_en: 'Warrior flow, gentle',
      media_url: 'https://example.com/warrior',
      is_template: false,
    });
  });

  test('a practice in use keeps its type and length; a refusal is named', async ({ page }) => {
    const state = await open(page, '/coach/library/p-box', { answer: '23514' });
    await expect(page.getByRole('heading', { level: 1, name: 'Edit practice' })).toBeFocused();
    await expect(page.getByLabel('Type')).toBeDisabled();
    await expect(page.getByLabel('Type')).toHaveValue('breathwork');
    await expect(page.getByLabel('Length in minutes')).toHaveAttribute('readonly', '');
    await expect(page.getByText(/A programme already uses this practice/)).toBeVisible();
    // In a programme: archived, never deleted.
    await expect(page.getByRole('button', { name: 'Delete practice' })).toHaveCount(0);
    await page.getByRole('group', { name: 'Español' }).getByLabel('Title').fill('Respiración en caja');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toHaveText(
      'Not saved: a programme now uses this practice, so its type and length can’t change. Add a new practice instead.',
    );
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0]?.method).toBe('PATCH');
    expect(state.writes[0]?.url.searchParams.get('id')).toBe('eq.p-box');
    expect(state.writes[0]?.body).toMatchObject({ title_es: 'Respiración en caja', duration_min: 5 });
    await expect(page).toHaveURL(/\/coach\/library\/p-box$/);
  });

  test('archive, restore and delete, each saying what happened', async ({ page }) => {
    const state = await open(page, '/coach/library/p-sun');
    await page.getByRole('button', { name: 'Archive practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    await expect(page.getByRole('status').filter({ hasText: 'archived' })).toHaveText(
      '“Sun salutation” archived.',
    );
    const archivedAt = (state.writes[0]?.body as { archived_at: string | null }).archived_at;
    expect(archivedAt).not.toBeNull();
    await page.getByText('Archived (2)').click();
    await page.getByRole('link', { name: 'Sun salutation' }).click();
    await expect(page.getByText('Not offered for new programmes. Restore it to use it again.')).toBeVisible();
    await page.getByRole('button', { name: 'Restore practice' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'back' })).toHaveText(
      '“Sun salutation” is back in the library.',
    );
    expect(state.writes[1]?.body).toEqual({ archived_at: null });

    await page.getByRole('link', { name: 'Sun salutation' }).click();
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
    await page.getByRole('button', { name: 'Keep it' }).click();
    await expect(page.getByRole('button', { name: 'Delete practice' })).toBeFocused();
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'deleted' })).toHaveText(
      '“Sun salutation” deleted.',
    );
    expect(state.writes[2]?.method).toBe('DELETE');
    expect(state.writes[2]?.url.searchParams.get('id')).toBe('eq.p-sun');
    await expect(rowTitles(page)).not.toContainText(['Sun salutation']);
  });

  test('a delete refused because a programme took it up says to archive', async ({ page }) => {
    await open(page, '/coach/library/p-sun', { answer: '23503' });
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not deleted' })).toHaveText(
      'Not deleted: a programme uses it now. Archive it instead.',
    );
    await expect(page).toHaveURL(/\/coach\/library\/p-sun$/);
  });

  test('a practice only in a draft programme is edited freely but archived, not deleted', async ({
    page,
  }) => {
    await open(page, '/coach/library/p-draft');
    await expect(page.getByLabel('Type')).toBeEnabled();
    await expect(page.getByLabel('Length in minutes')).not.toHaveAttribute('readonly', '');
    await expect(page.getByRole('button', { name: 'Archive practice' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete practice' })).toHaveCount(0);
  });

  test('in Spanish, by the Spanish titles', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await open(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Biblioteca de prácticas' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Yoga', 'Respiración', 'Movilidad']);
    await expect(rowTitles(page)).toHaveText([
      'Secuencia del guerrero',
      'Saludo al sol',
      'Respiración cuadrada',
      'Círculos de cadera',
    ]);
    await expect(page.locator('.library-row').first()).toContainText('Plantilla');
    await noSeriousAxeViolations(page);
  });

  test('a practice that isn’t there, a failed load and an empty library', async ({ page }) => {
    await open(page, '/coach/library/nope', { loads: [500, 500] });
    await expect(page.getByText('The library didn’t load')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Practice not found' })).toBeVisible();
    await page.getByRole('link', { name: 'Practice library' }).click();
    await expect(rowTitles(page)).toHaveCount(4);
  });

  test('an empty library says what to do', async ({ page }) => {
    await open(page, '/coach/library', { rows: [] });
    await expect(page.getByText('No practices yet')).toBeVisible();
    await expect(page.getByText('Add one in English and Spanish, then use it in a programme.')).toBeVisible();
  });
});
