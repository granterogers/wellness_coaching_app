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

// The coach's supplements (DECISIONS 2026-12-23) over a small routed database: the library's list
// and its form (with the "guidance, not a prescription" line), a programme's supplements apart from
// its practices, one added from the library with its usual amount, its amount and time changed,
// one taken out, and this week's "taken 3 of 3 days". The rules themselves are pgTAP's (056).

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const CLIENT = '00000000-0000-4000-8000-0000000000a1';
const PATH = `/coach/clients/${CLIENT}/programme`;

const dateIn = (zone: string, at = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const NOW = new Date();
const TODAY = dateIn('Europe/London', NOW);
const date = (n: number) => addDays(TODAY, n);
const MONDAY = addDays(TODAY, -((new Date(`${TODAY}T12:00:00Z`).getUTCDay() + 6) % 7));

const summaryRow = {
  coach_id: COACH_ID,
  client_id: CLIENT,
  full_name: 'Ana Ruiz',
  timezone: 'Europe/London',
  status: 'active',
  invited_at: `${date(-90)}T09:00:00Z`,
  started_on: date(-89),
  today: TODAY,
  programme_id: 'prog-live',
  programme_starts_on: date(-20),
  programme_ends_on: date(40),
  health_consent: true,
  sees_logs: true,
  last_active_at: `${TODAY}T08:00:00Z`,
  days: [],
  unheard_voice_notes: 0,
  health_updated: false,
};

const PRACTICES = [
  {
    id: 'p-sun',
    type: 'yoga',
    title_en: 'Sun salutation',
    title_es: 'Saludo al sol',
    instructions_en: '',
    instructions_es: '',
    duration_min: 10,
    media_url: null,
    is_template: false,
    archived_at: null,
    programme_items: [],
  },
];

type Supplement = {
  id: string;
  type: 'supplement';
  title_en: string;
  title_es: string;
  instructions_en: string;
  instructions_es: string;
  amount_en: string;
  amount_es: string;
  archived_at: string | null;
  programme_items: { id: string }[];
};
const SUPPLEMENTS: Supplement[] = [
  {
    id: 's-mag',
    type: 'supplement',
    title_en: 'Magnesium glycinate',
    title_es: 'Glicinato de magnesio',
    instructions_en: 'An hour before bed.',
    instructions_es: 'Una hora antes de dormir.',
    amount_en: '200 mg',
    amount_es: '200 mg',
    archived_at: null,
    programme_items: [{ id: 'i-mag' }],
  },
  {
    id: 's-vit',
    type: 'supplement',
    title_en: 'Vitamin D3',
    title_es: 'Vitamina D3',
    instructions_en: '',
    instructions_es: '',
    amount_en: '1000 IU',
    amount_es: '1000 UI',
    archived_at: null,
    programme_items: [],
  },
];

type Item = {
  id: string;
  programme_id: string;
  practice_id: string;
  cadence: string;
  days_of_week: number[] | null;
  times_per_week: number | null;
  time_of_day: string;
  sort_order: number;
  valid_from: string;
  valid_to: string | null;
  amount_en: string | null;
  amount_es: string | null;
  practices: { type: string };
};

const ITEMS: Item[] = [
  {
    id: 'i-sun',
    programme_id: 'prog-live',
    practice_id: 'p-sun',
    cadence: 'daily',
    days_of_week: null,
    times_per_week: null,
    time_of_day: 'morning',
    sort_order: 0,
    valid_from: date(-20),
    valid_to: null,
    amount_en: null,
    amount_es: null,
    practices: { type: 'yoga' },
  },
  {
    id: 'i-mag',
    programme_id: 'prog-live',
    practice_id: 's-mag',
    cadence: 'daily',
    days_of_week: null,
    times_per_week: null,
    time_of_day: 'before_bed',
    sort_order: 0,
    valid_from: date(-20),
    valid_to: null,
    amount_en: '200 mg',
    amount_es: '200 mg',
    practices: { type: 'supplement' },
  },
];

type Write = { path: string; body: unknown };

/** A draft for next week holding a supplement only (no practice). */
const DRAFT_ITEM: Item = {
  ...(ITEMS[1] as Item),
  id: 'i-draft-mag',
  programme_id: 'prog-draft',
  valid_from: date(7),
};

async function open(page: Page, path = PATH, { draft = false, onlyTodayOpen = false } = {}) {
  const state = {
    items: [...ITEMS, ...(draft ? [DRAFT_ITEM] : [])].map((i) => ({ ...i })),
    supplements: SUPPLEMENTS.map((s) => ({ ...s })),
    writes: [] as Write[],
  };
  await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, json(200, [summaryRow]));
  await page.route(`${BACKEND}/rest/v1/practices*`, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'GET')
      return json(
        200,
        url.searchParams.get('type') === 'eq.supplement' ? state.supplements : PRACTICES,
      )(route);
    const body = req.postDataJSON() as Partial<Supplement> & { id?: string };
    state.writes.push({ path: `practices ${req.method()}`, body });
    if (req.method() === 'POST') {
      state.supplements.push({ ...(body as Supplement), archived_at: null, programme_items: [] });
      return route.fulfill({ status: 201, body: '' });
    }
    const id = url.searchParams.get('id')?.replace('eq.', '');
    const target = state.supplements.find((s) => s.id === id);
    if (target) Object.assign(target, body);
    return route.fulfill({
      status: 204,
      headers: { 'access-control-expose-headers': 'content-range', 'content-range': `*/${target ? 1 : 0}` },
    });
  });
  await page.route(`${BACKEND}/rest/v1/programmes*`, (route) =>
    json(200, [
      {
        id: 'prog-live',
        title: 'Calm start',
        starts_on: date(-20),
        ends_on: date(40),
        status: 'active',
        programme_items: state.items.filter((i) => i.programme_id === 'prog-live'),
      },
      ...(draft
        ? [
            {
              id: 'prog-draft',
              title: 'Next steps',
              starts_on: date(7),
              ends_on: date(60),
              status: 'draft',
              programme_items: state.items.filter((i) => i.programme_id === 'prog-draft'),
            },
          ]
        : []),
    ])(route),
  );
  await page.route(`${BACKEND}/rest/v1/programme_items*`, async (route) => {
    const body = route.request().postDataJSON() as Item;
    state.writes.push({ path: 'programme_items', body });
    state.items.push({ ...body, valid_to: null, practices: { type: 'supplement' } });
    await route.fulfill({ status: 201, body: '' });
  });
  await page.route(`${BACKEND}/rest/v1/rpc/revise_programme_item`, async (route) => {
    const a = route.request().postDataJSON() as {
      item: string;
      new_id: string;
      amount_en?: string;
      amount_es?: string;
      time_of_day: string;
      cadence: string;
      days_of_week: number[] | null;
    };
    state.writes.push({ path: 'revise_programme_item', body: a });
    const old = state.items.find((i) => i.id === a.item);
    if (old) {
      // Started: a new version from the day after.
      old.valid_to = date(1);
      state.items.push({
        ...old,
        id: a.new_id,
        amount_en: a.amount_en ?? old.amount_en,
        amount_es: a.amount_es ?? old.amount_es,
        time_of_day: a.time_of_day,
        cadence: a.cadence,
        days_of_week: a.days_of_week,
        valid_from: date(1),
        valid_to: null,
      });
    }
    await json(200, a.new_id)(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/end_programme_item`, async (route) => {
    const { item } = route.request().postDataJSON() as { item: string };
    state.writes.push({ path: 'end_programme_item', body: item });
    const old = state.items.find((i) => i.id === item);
    if (old) old.valid_to = date(1);
    await route.fulfill({ status: 204, body: '' });
  });
  await page.route(`${BACKEND}/rest/v1/rpc/supplement_days`, async (route) => {
    const a = route.request().postDataJSON() as { client: string; from_date: string; to_date: string };
    state.writes.push({ path: 'supplement_days', body: a });
    const days: string[] = [];
    // onlyTodayOpen: a supplement new this morning, not taken yet.
    for (let d = onlyTodayOpen ? a.to_date : a.from_date; d <= a.to_date; d = addDays(d, 1)) days.push(d);
    await json(
      200,
      days.map((day) => ({
        day,
        item_id: 'i-mag',
        practice_id: 's-mag',
        title_en: 'Magnesium glycinate',
        title_es: 'Glicinato de magnesio',
        note_en: '',
        note_es: '',
        amount_en: '200 mg',
        amount_es: '200 mg',
        time_of_day: 'before_bed',
        taken: !onlyTodayOpen,
      })),
    )(route);
  });
  await page.clock.setFixedTime(NOW);
  await openSignedIn(page, coachSession('aal2', FACTORS), path);
  return state;
}

const supplements = (page: Page) => page.getByRole('region', { name: 'Supplements', exact: true }).first();

test.describe('the coach’s supplements', () => {
  test('@core a programme lists its supplements apart, with this week’s adherence', async ({ page }) => {
    const state = await open(page);
    const live = page.getByRole('region', { name: 'Calm start' });
    await expect(live.locator('.programme-items').first().locator('.programme-item-title')).toHaveText([
      'Sun salutation',
    ]);
    const group = supplements(page);
    await expect(group.locator('.programme-item-title')).toHaveText(['Magnesium glycinate']);
    await expect(group.locator('.programme-item-when')).toHaveText('200 mg · Before bed · Every day');
    const days = Math.round((Date.parse(TODAY) - Date.parse(MONDAY)) / 86_400_000) + 1;
    await expect(group.locator('.programme-item-taken')).toHaveText(
      `Taken ${days} of ${days} days this week`,
    );
    expect(state.writes.find((w) => w.path === 'supplement_days')?.body).toEqual({
      client: CLIENT,
      from_date: MONDAY,
      to_date: TODAY,
    });
    await noSeriousAxeViolations(page);
  });

  test('a supplement added today and not taken yet has nothing to count, never “0 of 0”', async ({
    page,
  }) => {
    await open(page, PATH, { onlyTodayOpen: true });
    const group = supplements(page);
    await expect(group.locator('.programme-item-taken')).toHaveText('Nothing to count yet this week');
  });

  test('adds one from the library with its usual amount, in one choice', async ({ page }) => {
    const state = await open(page);
    const group = supplements(page);
    await group.getByRole('button', { name: 'Add a supplement' }).click();
    await expect(group.getByText('This is guidance, not a prescription.', { exact: false })).toBeVisible();
    await group.getByLabel('Supplement').selectOption({ label: 'Vitamin D3' });
    await expect(group.getByLabel('Amount (English)')).toHaveValue('1000 IU');
    await expect(group.getByLabel('Amount (Spanish)')).toHaveValue('1000 UI');
    await group.getByLabel('When').selectOption({ label: 'With food' });
    await group.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(group.locator('.programme-item-title')).toHaveText(['Magnesium glycinate', 'Vitamin D3']);
    const added = state.writes.find((w) => w.path === 'programme_items')?.body;
    expect(added).toMatchObject({
      practice_id: 's-vit',
      amount_en: '1000 IU',
      amount_es: '1000 UI',
      time_of_day: 'with_food',
      cadence: 'daily',
      days_of_week: null,
      times_per_week: null,
      programme_id: 'prog-live',
      valid_from: TODAY,
    });
    await expect(page.locator('.programme-said')).toHaveText('Vitamin D3 added.');
  });

  test('changes the amount and time of one that has started, then takes it out', async ({ page }) => {
    const state = await open(page);
    const group = supplements(page);
    await group.getByRole('button', { name: 'Edit Magnesium glycinate' }).click();
    await group.getByLabel('Amount (English)').fill('300 mg');
    await group.getByLabel('Amount (Spanish)').fill('300 mg');
    await group.getByLabel('When').selectOption({ label: 'Evening' });
    await group.getByRole('button', { name: 'Save' }).click();
    await expect(group.locator('.programme-item-when')).toHaveText(/^300 mg · Evening · Every day · from /);
    expect(state.writes.find((w) => w.path === 'revise_programme_item')?.body).toMatchObject({
      item: 'i-mag',
      practice: 's-mag',
      amount_en: '300 mg',
      amount_es: '300 mg',
      time_of_day: 'evening',
      cadence: 'daily',
      times_per_week: null,
    });

    await group.getByRole('button', { name: 'Remove Magnesium glycinate' }).click();
    await group.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect.poll(() => state.writes.some((w) => w.path === 'end_programme_item')).toBe(true);
  });

  test('the library’s supplements: listed, and one added with both names and an amount', async ({ page }) => {
    const state = await open(page, '/coach/library');
    await page.getByRole('main').getByRole('link', { name: 'Supplements', exact: true }).click();
    await expect(page).toHaveURL(/\/coach\/library\/supplements$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Supplements' })).toBeFocused();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Library' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const group = page.getByRole('main');
    await expect(group.locator('.programme-item-title')).toHaveText(['Magnesium glycinate', 'Vitamin D3']);
    const heading = page.getByRole('heading', { level: 1, name: 'Supplements' });
    const before = await heading.boundingBox();
    await group.getByRole('button', { name: 'New supplement' }).click();
    const form = page.getByRole('form', { name: 'New supplement' });
    // The heading doesn't move as the button steps aside.
    expect(await heading.boundingBox()).toEqual(before);
    await expect(group.getByRole('button', { name: 'New supplement' })).toHaveCount(0);
    await expect(form).toContainText('This is guidance, not a prescription.');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form.getByLabel('Name (English)')).toHaveAccessibleDescription('Fill this in.');
    expect(state.writes).toEqual([]);
    await form.getByLabel('Name (English)').fill('Omega-3');
    await form.getByLabel('Name (Spanish)').fill('Omega-3');
    await form.getByLabel('Usual amount (English)').fill('1 capsule');
    await form.getByLabel('Usual amount (Spanish)').fill('1 cápsula');
    // A note is a few lines of free text.
    await expect(form.getByLabel('Note (English)')).toHaveJSProperty('tagName', 'TEXTAREA');
    await form.getByLabel('Note (English)').fill('With a meal.');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(group.getByRole('status')).toHaveText('Omega-3 saved.');
    expect(state.writes[0]).toMatchObject({
      path: 'practices POST',
      body: {
        type: 'supplement',
        title_en: 'Omega-3',
        title_es: 'Omega-3',
        amount_en: '1 capsule',
        amount_es: '1 cápsula',
        instructions_en: 'With a meal.',
        instructions_es: '',
        duration_min: null,
        coach_id: COACH_ID,
      },
    });
    await expect(group.locator('.programme-item-title')).toContainText(['Omega-3']);
    await noSeriousAxeViolations(page);
  });

  test('supplement rows line up with practice rows, on a plain tile', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    const live = page.getByRole('region', { name: 'Calm start' });
    const practiceTile = live.locator('.programme-items').first().locator('.programme-tint').first();
    const supplementTile = supplements(page).locator('.programme-tint').first();
    const [p, s] = [await practiceTile.boundingBox(), await supplementTile.boundingBox()];
    if (!p || !s) throw new Error('not laid out');
    expect(Math.abs(p.x - s.x)).toBeLessThan(1);
    expect(await supplementTile.evaluate((el) => getComputedStyle(el).boxShadow)).toBe('none');
    expect(await supplementTile.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
      'rgba(0, 0, 0, 0)',
    );
  });

  test('a draft holding only supplements can start', async ({ page }) => {
    await open(page, PATH, { draft: true });
    const draft = page.getByRole('region', { name: 'Next steps' });
    await expect(draft.locator('.programme-item-title')).toHaveText(['Magnesium glycinate']);
    await expect(draft.getByRole('button', { name: 'Start this programme' })).toBeEnabled();
    await expect(draft.getByText('Add a practice before starting it.')).toHaveCount(0);
  });

  test('in Spanish: the amount the client reads and this week’s count', async ({ page }) => {
    await open(page, `${PATH}?lang=es`);
    const group = page.getByRole('region', { name: 'Suplementos', exact: true }).first();
    const days = Math.round((Date.parse(TODAY) - Date.parse(MONDAY)) / 86_400_000) + 1;
    await expect(group.locator('.programme-item-taken')).toHaveText(
      `Lo ha tomado ${days} de ${days} días esta semana`,
    );
  });
});
