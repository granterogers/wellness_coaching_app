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
// page's reading of their answers, including the refusals it names, and of answers lost on the way
// back (pgTAP 036: an id made on the device lands once).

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
 * How the routed database answers one write: as itself (`ok`), refusing with a PostgREST code
 * (optionally after a programme `takesUp` the practice, as one could meanwhile), committing it but
 * losing the answer (`lost`), or changing nothing (`none`: another tab deleted it).
 */
type Answer = 'ok' | 'lost' | 'none' | { code: string; takesUp?: string };

/**
 * Routes `practices`: GET answers the rows (or `loads` in turn); writes are recorded, answered in
 * turn from `answers` (then `ok`), and change the rows as the database would, including its unique
 * id (a second insert with the same id is 23505).
 */
async function routeLibrary(
  page: Page,
  { rows = ROWS, loads = [] as number[], answers = [] as Answer[] } = {},
) {
  const state = {
    rows: rows.map((r) => ({ ...r })),
    writes: [] as Writes,
    loads: [...loads],
    answers: [...answers],
  };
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
    const id = url.searchParams.get('id')?.replace('eq.', '') ?? '';
    if (method === 'GET') {
      const load = state.loads.shift() ?? 200;
      if (load !== 200) {
        await json(load, { message: 'unavailable' })(route);
        return;
      }
      // The delete's check that a practice is gone asks for it by id.
      await json(
        200,
        id ? state.rows.filter((r) => r.id === id).map((r) => ({ id: r.id })) : state.rows,
      )(route);
      return;
    }
    const body: unknown = method === 'DELETE' ? null : req.postDataJSON();
    state.writes.push({ method, url, body });
    const answer = state.answers.shift() ?? 'ok';
    if (typeof answer === 'object') {
      const taken = state.rows.find((r) => r.id === answer.takesUp);
      if (taken) taken.programme_items = [{ programmes: { status: 'active' } }];
      await json(answer.code === '23503' ? 409 : answer.code === '500' ? 500 : 400, {
        code: answer.code,
        message: 'refused',
      })(route);
      return;
    }
    if (answer === 'none') {
      await counted(route, 0);
      return;
    }
    let count = 0;
    if (method === 'POST') {
      const made = body as Partial<Row> & { id: string };
      if (state.rows.some((r) => r.id === made.id)) {
        await json(409, { code: '23505', message: 'duplicate key value' })(route);
        return;
      }
      state.rows.push(row(made.id, made));
    } else if (method === 'PATCH') {
      const target = state.rows.find((r) => r.id === id);
      if (target) Object.assign(target, body);
      count = target ? 1 : 0;
    } else {
      const before = state.rows.length;
      state.rows = state.rows.filter((r) => r.id !== id);
      count = before - state.rows.length;
    }
    if (answer === 'lost') await route.abort('failed');
    else if (method === 'POST') await route.fulfill({ status: 201, body: '' });
    else await counted(route, count);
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
const notice = (page: Page) => page.locator('.library-notice');
const english = (page: Page) => page.getByRole('group', { name: 'English' });
const spanish = (page: Page) => page.getByRole('group', { name: 'Español' });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test.describe('practice library', () => {
  test('@core lists practices by type, templates first, with the other language beneath', async ({
    page,
  }) => {
    await open(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Practice library' })).toBeFocused();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Library' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Clients' })).not.toHaveAttribute(
      'aria-current',
    );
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
    // Written lower case, so it is read as a word; shown in capitals.
    await expect(warrior.locator('.roster-data')).toHaveText('20 min');
    await expect(warrior.locator('.roster-data')).toHaveCSS('text-transform', 'uppercase');
    // Archived practices wait behind their own disclosure.
    const archived = page.locator('.library-archived');
    await expect(archived.getByRole('link', { name: 'Body scan' })).toBeHidden();
    await archived.getByText('Archived (1)').click();
    await expect(archived.getByRole('link', { name: 'Body scan' })).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('the coach bar moves between clients and the library, and a client’s page is Clients', async ({
    page,
  }) => {
    await open(page, '/coach');
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Clients' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await page.getByRole('navigation').getByRole('link', { name: 'Library' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Practice library' })).toBeFocused();
    await page.getByRole('navigation').getByRole('link', { name: 'Clients' }).click();
    await expect(page).toHaveURL(/\/coach$/);
    await page.goto('/coach/clients/00000000-0000-4000-8000-0000000000a1');
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Clients' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Library' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  test('@core adds a practice in both languages, naming each missing field first', async ({ page }) => {
    const state = await open(page);
    await page.getByRole('link', { name: 'New practice' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'New practice' })).toBeFocused();
    await page.getByRole('button', { name: 'Save practice' }).click();
    // Nothing sent; the first field with a problem takes focus.
    await expect(page.getByLabel('Length in minutes')).toBeFocused();
    await expect(page.getByText('Add the length in minutes.')).toBeVisible();
    await expect(page.getByText('Add a title.')).toHaveCount(2);
    await noSeriousAxeViolations(page);
    expect(state.writes).toEqual([]);

    await page.getByLabel('Type').selectOption('breathwork');
    await page.getByLabel('Length in minutes').fill('7.5');
    await english(page).getByLabel('Title').fill('  Coherent breathing ');
    await english(page).getByLabel('Instructions').fill('In for five, out for five.');
    await spanish(page).getByLabel('Title').fill('Respiración coherente');
    await page.getByLabel('Link (optional)').fill('http://example.com');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByText('A whole number of minutes, from 1 to 240.')).toBeVisible();
    await expect(page.getByText('A link starting with https://, with no spaces.')).toBeVisible();
    expect(state.writes).toEqual([]);

    await page.getByLabel('Length in minutes').fill('6');
    await page.getByLabel('Link (optional)').fill('');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    await expect(notice(page)).toHaveText('Practice “Coherent breathing” saved.');
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0]?.method).toBe('POST');
    const sent = state.writes[0]?.body as Record<string, unknown>;
    expect(sent.id).toMatch(UUID);
    expect(sent).toEqual({
      id: sent.id,
      coach_id: COACH_ID,
      type: 'breathwork',
      title_en: 'Coherent breathing',
      title_es: 'Respiración coherente',
      instructions_en: 'In for five, out for five.',
      instructions_es: '',
      duration_min: 6,
      media_url: null,
      is_template: false,
      // The guide, left empty (e2e/library-guide.spec.ts sets it).
      illustration: null,
      daypart: null,
      timer: null,
      breath_pattern: null,
      benefits_en: '',
      benefits_es: '',
      research: [],
      audio_path: null,
      video_path: null,
    });
    await expect(rowTitles(page)).toContainText(['Coherent breathing']);
    // The notice was taken out of history: a reload doesn't say it again.
    await page.reload();
    await expect(rowTitles(page)).toContainText(['Coherent breathing']);
    await expect(notice(page)).toBeEmpty();
  });

  test('the notice arrives after the page, so it is announced as a change', async ({ page }) => {
    await open(page, '/coach/library/p-sun');
    await page.evaluate(() => {
      const w = window as unknown as { seen: string[] };
      w.seen = [];
      new MutationObserver(() => {
        const region = document.querySelector('.library-notice');
        if (region) w.seen.push(region.textContent);
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await page.getByRole('button', { name: 'Archive practice' }).click();
    await expect(notice(page)).toHaveText('Practice “Sun salutation” archived.');
    const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
    // The region was in the page, empty, before the text arrived.
    expect(seen[0]).toBe('');
  });

  test('a save whose answer was lost, sent again, makes one practice', async ({ page }) => {
    const state = await open(page, '/coach/library/new', { answers: ['lost'] });
    await page.getByLabel('Length in minutes').fill('12');
    await english(page).getByLabel('Title').fill('Evening wind-down');
    await spanish(page).getByLabel('Title').fill('Relajación nocturna');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toHaveText(
      'Not saved. Check the connection and try again.',
    );
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(notice(page)).toHaveText('Practice “Evening wind-down” saved.');
    // The same id both times: the second insert was a duplicate key, then written over by id.
    const [first, second, third] = state.writes;
    const id = (first?.body as { id: string }).id;
    expect(id).toMatch(UUID);
    expect((second?.body as { id: string }).id).toBe(id);
    expect(third?.method).toBe('PATCH');
    expect(third?.url.searchParams.get('id')).toBe(`eq.${id}`);
    await expect(rowTitles(page).filter({ hasText: 'Evening wind-down' })).toHaveCount(1);
  });

  test('a new practice can start from a template, as the coach’s own', async ({ page }) => {
    const state = await open(page, '/coach/library/new');
    await page.getByLabel('Start from a template').selectOption({ label: 'Warrior flow' });
    await expect(english(page).getByLabel('Title')).toHaveValue('Warrior flow');
    await expect(english(page).getByLabel('Instructions')).toHaveValue('Move with the breath.');
    await expect(spanish(page).getByLabel('Title')).toHaveValue('Secuencia del guerrero');
    await expect(page.getByLabel('Length in minutes')).toHaveValue('20');
    await expect(page.getByLabel('Template: a starting point for new practices')).not.toBeChecked();
    await english(page).getByLabel('Title').fill('Warrior flow, gentle');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.writes[0]?.body).toMatchObject({
      type: 'yoga',
      title_en: 'Warrior flow, gentle',
      media_url: 'https://example.com/warrior',
      is_template: false,
    });
  });

  test('choosing a template over typed work asks first', async ({ page }) => {
    await open(page, '/coach/library/new');
    await english(page).getByLabel('Title').fill('My own');
    await expect(english(page).getByLabel('Title')).toHaveValue('My own');
    const select = page.getByLabel('Start from a template');
    await select.selectOption({ label: 'Warrior flow' });
    const ask = page.getByRole('group', { name: 'Replace what you’ve typed with “Warrior flow”?' });
    await expect(ask).toBeVisible();
    // Keep mine comes first and takes focus; the select shows what was picked while asking.
    await expect(ask.getByRole('button')).toHaveText(['Keep mine', 'Replace']);
    await expect(page.getByRole('button', { name: 'Keep mine' })).toBeFocused();
    await expect(select).toHaveValue('p-warrior');
    await page.getByRole('button', { name: 'Keep mine' }).click();
    await expect(select).toBeFocused();
    await expect(select).toHaveValue('');
    await expect(english(page).getByLabel('Title')).toHaveValue('My own');
    await select.selectOption({ label: 'Warrior flow' });
    await page.getByRole('button', { name: 'Replace' }).click();
    await expect(english(page).getByLabel('Title')).toHaveValue('Warrior flow');
    await expect(select).toHaveValue('p-warrior');
    // Untouched since, another choice replaces it without asking.
    await select.selectOption({ label: 'No template' });
    await expect(english(page).getByLabel('Title')).toHaveValue('');
    // Typed on again, choosing no template asks before clearing it.
    // As a person would: into the field first (mobile WebKit can keep focus on the select).
    await english(page).getByLabel('Title').click();
    await english(page).getByLabel('Title').fill('Mine again');
    await expect(english(page).getByLabel('Title')).toHaveValue('Mine again');
    await select.selectOption({ label: 'Warrior flow' });
    await page.getByRole('button', { name: 'Replace' }).click();
    // As a person would: into the field first (mobile WebKit can keep focus on the select).
    await english(page).getByLabel('Title').click();
    await english(page).getByLabel('Title').fill('Changed');
    await expect(english(page).getByLabel('Title')).toHaveValue('Changed');
    await select.selectOption({ label: 'No template' });
    await expect(page.getByRole('group', { name: 'Clear what you’ve typed?' })).toBeVisible();
    await page.getByRole('button', { name: 'Replace' }).click();
    await expect(english(page).getByLabel('Title')).toHaveValue('');
  });

  test('a practice in use keeps its type and length, and the rest still saves', async ({ page }) => {
    const state = await open(page, '/coach/library/p-box');
    await expect(page.getByRole('heading', { level: 1, name: 'Edit practice' })).toBeFocused();
    await expect(page.getByLabel('Type')).toBeDisabled();
    await expect(page.getByLabel('Type')).toHaveValue('breathwork');
    await expect(page.getByLabel('Length in minutes')).toHaveAttribute('readonly', '');
    await expect(page.getByText('From 1 to 240.')).toHaveCount(0);
    await expect(page.getByText(/A started programme uses this practice/)).toBeVisible();
    // In a programme: archived, never deleted.
    await expect(page.getByRole('button', { name: 'Delete practice' })).toHaveCount(0);
    await spanish(page).getByLabel('Title').fill('Respiración en caja');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(notice(page)).toHaveText('Practice “Box breathing” saved.');
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0]?.method).toBe('PATCH');
    expect(state.writes[0]?.url.searchParams.get('id')).toBe('eq.p-box');
    expect(state.writes[0]?.body).toMatchObject({
      type: 'breathwork',
      title_es: 'Respiración en caja',
      duration_min: 5,
    });
  });

  test('taken up by a programme while open: the length goes back, and the other changes save', async ({
    page,
  }) => {
    const state = await open(page, '/coach/library/p-sun', {
      answers: [{ code: '23514', takesUp: 'p-sun' }],
    });
    await page.getByLabel('Length in minutes').fill('25');
    await english(page).getByLabel('Instructions').fill('Slowly.');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toHaveText(
      'Not saved: a started programme now uses this practice, so its type and length can’t change. Your other changes are still here: save again to keep them.',
    );
    // The refetch shows it in use: the stored length, locked; the instructions as typed.
    await expect(page.getByLabel('Length in minutes')).toHaveValue('15');
    await expect(page.getByLabel('Length in minutes')).toHaveAttribute('readonly', '');
    await expect(english(page).getByLabel('Instructions')).toHaveValue('Slowly.');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(notice(page)).toHaveText('Practice “Sun salutation” saved.');
    expect(state.writes[0]?.body).toMatchObject({ duration_min: 25 });
    expect(state.writes[1]?.body).toMatchObject({ duration_min: 15, instructions_en: 'Slowly.' });
  });

  test('other refusals are plain failures, not "in use" nor the connection', async ({ page }) => {
    // A check the page didn't foresee (23514 without a type or length change), a server error, and
    // a write that changed nothing (another tab deleted the practice).
    await open(page, '/coach/library/p-sun', { answers: [{ code: '23514' }, { code: '500' }, 'none'] });
    await spanish(page).getByLabel('Title').fill('Saludo al sol, lento');
    const alert = page.getByRole('alert').filter({ hasText: 'Not saved' });
    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: 'Save practice' }).click();
      await expect(alert).toHaveText('Not saved. Try again in a moment.');
      await spanish(page)
        .getByLabel('Title')
        .fill(`Saludo al sol, lento ${String(i)}`);
    }
    await expect(page).toHaveURL(/\/coach\/library\/p-sun$/);
  });

  test('archive, restore and delete, each saying what happened', async ({ page }) => {
    const state = await open(page, '/coach/library/p-sun');
    await page.getByRole('button', { name: 'Archive practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    await expect(notice(page)).toHaveText('Practice “Sun salutation” archived.');
    // A time is sent; the database stamps its own (pgTAP 036).
    expect((state.writes[0]?.body as { archived_at: string | null }).archived_at).not.toBeNull();
    await page.getByText('Archived (2)').click();
    await page.getByRole('link', { name: 'Sun salutation' }).click();
    await expect(page.getByText('Not offered for new programmes. Restore it to use it again.')).toBeVisible();
    await page.getByRole('button', { name: 'Restore practice' }).click();
    await expect(notice(page)).toHaveText('Practice “Sun salutation” is back in the library.');
    expect(state.writes[1]?.body).toEqual({ archived_at: null });

    await page.getByRole('link', { name: 'Sun salutation' }).click();
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
    await noSeriousAxeViolations(page);
    await page.getByRole('button', { name: 'Keep it' }).click();
    await expect(page.getByRole('button', { name: 'Delete practice' })).toBeFocused();
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(notice(page)).toHaveText('Practice “Sun salutation” deleted.');
    expect(state.writes[2]?.method).toBe('DELETE');
    expect(state.writes[2]?.url.searchParams.get('id')).toBe('eq.p-sun');
    await expect(rowTitles(page)).not.toContainText(['Sun salutation']);
  });

  test('unsaved changes hold back archive and delete', async ({ page }) => {
    const state = await open(page, '/coach/library/p-sun');
    await english(page).getByLabel('Title').fill('Sun salutation B');
    await expect(page.getByText('Save your changes above first, or change them back.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Archive practice' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Delete practice' })).toBeDisabled();
    // Typed back as it was (spaces aside), nothing is changed.
    await english(page).getByLabel('Title').fill('Sun salutation ');
    await expect(page.getByRole('button', { name: 'Archive practice' })).toBeEnabled();
    expect(state.writes).toEqual([]);
  });

  test('a delete whose answer was lost is done once it is gone', async ({ page }) => {
    const state = await open(page, '/coach/library/p-sun', { answers: ['lost'] });
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(notice(page)).toHaveText('Practice “Sun salutation” deleted.');
    expect(state.writes.map((w) => w.method)).toEqual(['DELETE']);
  });

  test('a delete that failed with the practice still there says so', async ({ page }) => {
    await open(page, '/coach/library/p-sun', { answers: [{ code: '500' }] });
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not deleted' })).toHaveText(
      'Not deleted. Try again.',
    );
    await expect(page).toHaveURL(/\/coach\/library\/p-sun$/);
  });

  test('a delete refused because a programme took it up says to archive', async ({ page }) => {
    await open(page, '/coach/library/p-sun', { answers: [{ code: '23503', takesUp: 'p-sun' }] });
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not deleted' })).toHaveText(
      'Not deleted: a programme uses it now. Archive it instead.',
    );
    // The question goes with the refusal; focus goes to what is left to do.
    await expect(page.getByRole('button', { name: 'Archive practice' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Delete practice' })).toHaveCount(0);
    await expect(page).toHaveURL(/\/coach\/library\/p-sun$/);
  });

  test('a refused archive and restore say so', async ({ page }) => {
    await open(page, '/coach/library/p-sun', { answers: [{ code: '500' }] });
    await page.getByRole('button', { name: 'Archive practice' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not archived' })).toHaveText(
      'Not archived. Try again.',
    );
    await page.goto('/coach/library/p-old');
    await page.unroute(`${BACKEND}/rest/v1/practices*`);
    await routeLibrary(page, { answers: ['none'] });
    await page.reload();
    await page.getByRole('button', { name: 'Restore practice' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not restored' })).toHaveText(
      'Not restored. Try again.',
    );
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
    // The editor: labels in the coach's language; only each language's text carries its own.
    await page.getByRole('link', { name: 'Saludo al sol' }).click();
    await expect(page.getByRole('group', { name: 'English' }).getByLabel('Título')).toHaveAttribute(
      'lang',
      'en',
    );
    await expect(page.getByRole('group', { name: 'Español' }).getByLabel('Título')).toHaveAttribute(
      'lang',
      'es',
    );
    await expect(page.locator('fieldset[lang]')).toHaveCount(0);
    await noSeriousAxeViolations(page);
  });

  test('a practice that isn’t there, and a failed load that a retry mends', async ({ page }) => {
    await open(page, '/coach/library/nope', { loads: [500, 500] });
    await expect(page.getByText('The library didn’t load')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    // The button went with the error: focus goes to the page's heading, not the body.
    await expect(page.getByRole('heading', { level: 1, name: 'Practice not found' })).toBeFocused();
    await page.getByRole('link', { name: 'Practice library' }).click();
    await expect(rowTitles(page)).toHaveCount(4);
  });

  test('the list mends after a failed load too', async ({ page }) => {
    await open(page, '/coach/library', { loads: [500, 500] });
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(rowTitles(page)).toHaveCount(4);
    await expect(page.getByRole('heading', { level: 1, name: 'Practice library' })).toBeFocused();
  });

  test('an empty library says what to do', async ({ page }) => {
    await open(page, '/coach/library', { rows: [] });
    await expect(page.getByText('No practices yet')).toBeVisible();
    await expect(page.getByText('Add one in English and Spanish, then use it in a programme.')).toBeVisible();
  });
});
