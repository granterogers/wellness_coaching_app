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

// The coach's programme editor (brief §6, §10) over a routed database that follows the RPCs'
// rules (pgTAP 037): an item not started changes in place, a started one gets a new version from
// the day after the latest date on earth, taking out a started item stops it then, and starting a
// draft ends the live programme. What the coach may write is RLS's and the guards' business (pgTAP
// 018, 037 and the fuzz); here the page's reading of the data and of the answers, including
// refusals and answers lost on the way back.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const CLIENT = '00000000-0000-4000-8000-0000000000a1';
const PATH = `/coach/clients/${CLIENT}/programme`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const dateIn = (zone: string, at = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/**
 * One instant for the test and the page (the page's clock is fixed to it), so a day can't turn
 * between them. The client's today (London), and the database's: the latest date on earth.
 */
const NOW = new Date();
const TODAY = dateIn('Europe/London', NOW);
const LATEST = dateIn('Etc/GMT-14', NOW);
const NEXT = addDays(LATEST, 1);
const date = (n: number) => addDays(TODAY, n);
const shown = (day: string, locale = 'en-GB') =>
  new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));

const summaryRow = (over: Record<string, unknown> = {}) => ({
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
  ...over,
});

const practice = (id: string, type: string, en: string, es: string, over: Record<string, unknown> = {}) => ({
  id,
  type,
  title_en: en,
  title_es: es,
  instructions_en: '',
  instructions_es: '',
  duration_min: 10,
  media_url: null,
  is_template: false,
  archived_at: null,
  programme_items: [],
  ...over,
});

const PRACTICES = [
  practice('p-sun', 'yoga', 'Sun salutation', 'Saludo al sol'),
  practice('p-box', 'breathwork', 'Box breathing', 'Respiración cuadrada', { duration_min: 5 }),
  practice('p-hip', 'mobility', 'Hip circles', 'Círculos de cadera'),
  practice('p-scan', 'meditation', 'Body scan', 'Escaneo corporal', { duration_min: 15 }),
  practice('p-old', 'stretching', 'Old stretch', 'Estiramiento viejo', {
    archived_at: '2026-11-01T09:00:00Z',
  }),
];

type Programme = { id: string; title: string; starts_on: string; ends_on: string; status: string };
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
};

const item = (id: string, programme: string, practiceId: string, over: Partial<Item> = {}): Item => ({
  id,
  programme_id: programme,
  practice_id: practiceId,
  cadence: 'daily',
  days_of_week: null,
  times_per_week: null,
  time_of_day: 'anytime',
  sort_order: 0,
  valid_from: date(-20),
  valid_to: null,
  ...over,
});

const PROGRAMMES: Programme[] = [
  { id: 'prog-past', title: 'Autumn reset', starts_on: date(-80), ends_on: date(-21), status: 'ended' },
  { id: 'prog-live', title: 'Calm start', starts_on: date(-20), ends_on: date(40), status: 'active' },
  { id: 'prog-draft', title: 'Spring', starts_on: date(41), ends_on: date(90), status: 'draft' },
];

const ITEMS: Item[] = [
  item('i-sun', 'prog-live', 'p-sun', { time_of_day: 'morning', sort_order: 0 }),
  item('i-box', 'prog-live', 'p-box', { cadence: 'weekdays', sort_order: 1 }),
  item('i-hip', 'prog-live', 'p-hip', {
    cadence: 'specific_days',
    days_of_week: [1, 3, 5],
    time_of_day: 'evening',
    sort_order: 2,
  }),
  // A version that ended: not shown.
  item('i-gone', 'prog-live', 'p-scan', { sort_order: 3, valid_to: date(-5) }),
  item('i-scan', 'prog-draft', 'p-scan', { valid_from: date(41) }),
];

/**
 * How the routed database answers one write: as itself (`ok`), refusing with a code, committing
 * it but losing the answer (`lost`), or with no answer at all (`network`: nothing committed).
 */
type Answer = 'ok' | 'lost' | 'network' | { code: string };
type Write = { method: string; path: string; body: unknown; id?: string };

/** Routes the programmes, their items and the three RPCs as one small database. */
async function routeProgrammes(
  page: Page,
  { programmes = PROGRAMMES, items = ITEMS, answers = [] as Answer[] } = {},
) {
  const state = {
    programmes: programmes.map((p) => ({ ...p })),
    items: items.map((i) => ({ ...i })),
    writes: [] as Write[],
    answers: [...answers],
    /** Loads of the programmes to fail from now on (each query tries twice). */
    failLoads: 0,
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
  const started = (i: Item) =>
    state.programmes.find((p) => p.id === i.programme_id)?.status !== 'draft' && i.valid_from <= LATEST;
  /** Records a write and says how to answer it; null means answered (refused or never sent). */
  const answer = async (route: Route, path: string): Promise<'ok' | 'lost' | null> => {
    const req = route.request();
    const body: unknown = req.method() === 'DELETE' ? null : req.postDataJSON();
    const id = new URL(req.url()).searchParams.get('id')?.replace('eq.', '');
    state.writes.push({ method: req.method(), path, body, ...(id ? { id } : {}) });
    const a = state.answers.shift() ?? 'ok';
    if (a === 'network') {
      await route.abort('failed');
      return null;
    }
    if (typeof a === 'object') {
      await json(a.code === '500' ? 500 : 400, { code: a.code, message: 'refused' })(route);
      return null;
    }
    return a;
  };
  const reply = async (route: Route, how: 'ok' | 'lost', send: () => Promise<void>) => {
    if (how === 'lost') await route.abort('failed');
    else await send();
  };
  const idOf = (url: URL) => url.searchParams.get('id')?.replace('eq.', '') ?? '';

  await page.route(`${BACKEND}/rest/v1/programmes*`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const id = idOf(url);
    if (req.method() === 'GET') {
      if (id) {
        await json(
          200,
          state.programmes.filter((p) => p.id === id).map((p) => ({ id: p.id })),
        )(route);
        return;
      }
      if (state.failLoads > 0) {
        state.failLoads -= 1;
        await json(500, { message: 'unavailable' })(route);
        return;
      }
      const rows = [...state.programmes]
        .sort((a, b) => a.starts_on.localeCompare(b.starts_on))
        .map((p) => ({ ...p, programme_items: state.items.filter((i) => i.programme_id === p.id) }));
      await json(200, rows)(route);
      return;
    }
    const how = await answer(route, 'programmes');
    if (how === null) return;
    if (req.method() === 'POST') {
      const made = req.postDataJSON() as Programme;
      if (state.programmes.some((p) => p.id === made.id)) {
        await json(409, { code: '23505', message: 'duplicate key value' })(route);
        return;
      }
      state.programmes.push({ ...made, status: 'draft' });
      await reply(route, how, () => route.fulfill({ status: 201, body: '' }));
    } else if (req.method() === 'PATCH') {
      const target = state.programmes.find((p) => p.id === id);
      const before = target && { ...target };
      const sent = req.postDataJSON() as Partial<Programme>;
      // programmes_move_items: a start moves on its own, never as the programme starts or ends.
      if (
        before &&
        sent.starts_on !== undefined &&
        sent.starts_on !== before.starts_on &&
        sent.status !== undefined &&
        sent.status !== before.status
      ) {
        await json(400, { code: '23514', message: 'move a programme’s start on its own' })(route);
        return;
      }
      if (target) Object.assign(target, sent);
      // One not started shifts its practices not started by as many days.
      if (
        target &&
        before &&
        target.starts_on !== before.starts_on &&
        (target.status === 'draft' || before.starts_on > LATEST)
      ) {
        const shift = (Date.parse(target.starts_on) - Date.parse(before.starts_on)) / 86_400_000;
        const move = (day: string) =>
          new Date(Date.parse(day) + shift * 86_400_000).toISOString().slice(0, 10);
        for (const i of state.items)
          if (i.programme_id === target.id && (target.status === 'draft' || i.valid_from > LATEST)) {
            i.valid_from = move(i.valid_from);
            if (i.valid_to !== null) i.valid_to = move(i.valid_to);
          }
      }
      await reply(route, how, () => counted(route, target ? 1 : 0));
    } else {
      const before = state.programmes.length;
      state.programmes = state.programmes.filter((p) => p.id !== id);
      state.items = state.items.filter((i) => i.programme_id !== id);
      await reply(route, how, () => counted(route, before - state.programmes.length));
    }
  });

  await page.route(`${BACKEND}/rest/v1/programme_items*`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const id = idOf(url);
    if (req.method() === 'GET') {
      await json(
        200,
        state.items.filter((i) => i.id === id).map((i) => ({ id: i.id })),
      )(route);
      return;
    }
    const how = await answer(route, 'programme_items');
    if (how === null) return;
    if (req.method() === 'POST') {
      const made = req.postDataJSON() as Item;
      if (state.items.some((i) => i.id === made.id)) {
        await json(409, { code: '23505', message: 'duplicate key value' })(route);
        return;
      }
      state.items.push({ ...item(made.id, made.programme_id, made.practice_id), ...made });
      await reply(route, how, () => route.fulfill({ status: 201, body: '' }));
    } else {
      const target = state.items.find((i) => i.id === id);
      if (target) Object.assign(target, req.postDataJSON());
      await reply(route, how, () => counted(route, target ? 1 : 0));
    }
  });

  await page.route(`${BACKEND}/rest/v1/rpc/revise_programme_item`, async (route) => {
    const how = await answer(route, 'revise_programme_item');
    if (how === null) return;
    const a = route.request().postDataJSON() as {
      item: string;
      new_id: string;
      practice: string;
      cadence: string;
      days_of_week: number[] | null;
      times_per_week: number | null;
      time_of_day: string;
    };
    const old = state.items.find((i) => i.id === a.item);
    if (!old) {
      await json(403, { code: '42501', message: 'not allowed' })(route);
      return;
    }
    const values = {
      practice_id: a.practice,
      cadence: a.cadence,
      days_of_week: a.days_of_week,
      times_per_week: a.times_per_week,
      time_of_day: a.time_of_day,
    };
    let result = old.id;
    const same = (Object.keys(values) as (keyof typeof values)[]).every(
      (k) => JSON.stringify(old[k]) === JSON.stringify(values[k]),
    );
    if (!started(old)) Object.assign(old, values);
    else if (same && !state.items.some((i) => i.id === a.new_id)) result = old.id;
    else if (state.items.some((i) => i.id === a.new_id)) result = a.new_id;
    else if (old.valid_to !== null && old.valid_to <= NEXT) {
      await json(400, { code: '23514', message: 'ends before a change could start' })(route);
      return;
    } else {
      state.items.push({ ...old, ...values, id: a.new_id, valid_from: NEXT });
      old.valid_to = NEXT;
      result = a.new_id;
    }
    await reply(route, how, () => json(200, result)(route));
  });

  await page.route(`${BACKEND}/rest/v1/rpc/end_programme_item`, async (route) => {
    const how = await answer(route, 'end_programme_item');
    if (how === null) return;
    const { item: id } = route.request().postDataJSON() as { item: string };
    const old = state.items.find((i) => i.id === id);
    if (!old) {
      await json(403, { code: '42501', message: 'not allowed' })(route);
      return;
    }
    if (!started(old)) state.items = state.items.filter((i) => i.id !== id);
    else if (old.valid_to === null || old.valid_to > NEXT) old.valid_to = NEXT;
    await reply(route, how, () => route.fulfill({ status: 204, body: '' }));
  });

  await page.route(`${BACKEND}/rest/v1/rpc/start_programme`, async (route) => {
    const how = await answer(route, 'start_programme');
    if (how === null) return;
    const { programme: id } = route.request().postDataJSON() as { programme: string };
    const draft = state.programmes.find((p) => p.id === id);
    if (draft?.status === 'draft') {
      for (const p of state.programmes) if (p.status === 'active') p.status = 'ended';
      draft.status = 'active';
    }
    await reply(route, how, () => route.fulfill({ status: 204, body: '' }));
  });
  return state;
}

async function open(
  page: Page,
  options: Parameters<typeof routeProgrammes>[1] & {
    summary?: Record<string, unknown>;
    heading?: string;
  } = {},
) {
  await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, json(200, [summaryRow(options.summary)]));
  await page.route(`${BACKEND}/rest/v1/practices*`, json(200, PRACTICES));
  const state = await routeProgrammes(page, options);
  await page.clock.setFixedTime(NOW);
  await openSignedIn(page, coachSession('aal2', FACTORS), PATH);
  await expect(
    page.getByRole('heading', { level: 1, name: options.heading ?? 'Ana Ruiz’s programme' }),
  ).toBeFocused();
  return state;
}

const section = (page: Page, title: string) => page.getByRole('region', { name: title });
const titles = (page: Page, title: string) => section(page, title).locator('.programme-item-title');
const said = (page: Page) => page.locator('.programme-said');

test.describe('programme editor', () => {
  test('@core shows the live programme, the next draft and past ones, from the client’s page', async ({
    page,
  }) => {
    await open(page);

    const live = section(page, 'Calm start');
    await expect(live).toContainText('Live');
    await expect(live).toContainText(`${shown(date(-20))} to ${shown(date(40))}`);
    await expect(titles(page, 'Calm start')).toHaveText(['Sun salutation', 'Box breathing', 'Hip circles']);
    await expect(live.locator('.programme-item-when')).toHaveText([
      'Every day · Morning',
      'Weekdays · Anytime',
      'Mon, Wed, Fri · Evening',
    ]);
    const draft = section(page, 'Spring');
    await expect(draft).toContainText('Draft');
    await expect(titles(page, 'Spring')).toHaveText(['Body scan']);
    await expect(draft.locator('.programme-item-when')).toHaveText('Every day · Anytime');
    // One practice: nothing to reorder, so no Up or Down at all.
    await expect(draft.getByRole('button', { name: /^Move Body scan (up|down)$/ })).toHaveCount(0);
    await expect(draft.getByRole('button', { name: 'Edit Body scan' })).toBeVisible();
    // The first and last can't move further.
    await expect(live.getByRole('button', { name: 'Move Sun salutation up' })).toBeDisabled();
    await expect(live.getByRole('button', { name: 'Move Hip circles down' })).toBeDisabled();

    const past = page.locator('.programme-past');
    await expect(past.getByText('Autumn reset')).toBeHidden();
    await past.getByText('Past programme (1)').click();
    await expect(past.getByText('Autumn reset')).toBeVisible();
    await noSeriousAxeViolations(page);
    await expect(page.getByRole('link', { name: 'Back to Ana Ruiz' })).toHaveAttribute(
      'href',
      `/coach/clients/${CLIENT}`,
    );
  });

  test('@core adds a practice to the live programme from today, naming what’s missing', async ({ page }) => {
    const state = await open(page);
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Add a practice' }).click();
    await expect(live.getByText('It shows on Ana Ruiz’s Today straight away.')).toBeVisible();
    // Archived practices aren't offered.
    await expect(live.getByLabel('Practice').locator('option')).toHaveText([
      'Choose a practice',
      'Sun salutation · 10 min',
      'Body scan · 15 min',
      'Box breathing · 5 min',
      'Hip circles · 10 min',
    ]);
    await live.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(live.getByLabel('Practice')).toBeFocused();
    await expect(live.getByText('Choose a practice.')).toBeVisible();

    await live.getByLabel('Practice').selectOption('p-scan');
    await live.getByLabel('How often').selectOption('specific_days');
    await live.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(live.getByText('Choose at least one day.')).toBeVisible();
    await live.getByLabel('Tue').check();
    await live.getByLabel('Thu').check();
    await live.getByLabel('Time of day').selectOption('evening');
    await live.getByRole('button', { name: 'Add', exact: true }).click();

    await expect(said(page)).toHaveText('Body scan added.');
    await expect(titles(page, 'Calm start')).toHaveText([
      'Sun salutation',
      'Box breathing',
      'Hip circles',
      'Body scan',
    ]);
    await expect(live.getByRole('button', { name: 'Add a practice' })).toBeFocused();
    expect(state.writes).toHaveLength(1);
    const body = state.writes[0]?.body as Item;
    expect(body.id).toMatch(UUID);
    expect(body).toMatchObject({
      programme_id: 'prog-live',
      practice_id: 'p-scan',
      cadence: 'specific_days',
      days_of_week: [2, 4],
      times_per_week: null,
      time_of_day: 'evening',
      // After the practices shown (an ended version's place doesn't count).
      sort_order: 3,
      valid_from: TODAY,
    });
    await noSeriousAxeViolations(page);
  });

  test('a lost answer to an add, sent again, lands once', async ({ page }) => {
    const state = await open(page, { answers: ['lost'] });
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Add a practice' }).click();
    await live.getByLabel('Practice').selectOption('p-scan');
    await live.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(
      live.getByText('No answer came back, so it may or may not have saved. Check the list and try again.'),
    ).toBeVisible();
    await live.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(said(page)).toHaveText('Body scan added.');
    expect(state.writes.map((w) => w.path)).toEqual([
      'programme_items',
      'programme_items',
      'revise_programme_item',
    ]);
    const first = state.writes[0]?.body as Item;
    expect((state.writes[1]?.body as Item).id).toBe(first.id);
    expect((state.writes[2]?.body as { item: string }).item).toBe(first.id);
    expect(
      state.items.filter(
        (i) => i.practice_id === 'p-scan' && i.programme_id === 'prog-live' && i.valid_to === null,
      ),
    ).toHaveLength(1);
    await expect(titles(page, 'Calm start')).toHaveText([
      'Sun salutation',
      'Box breathing',
      'Hip circles',
      'Body scan',
    ]);
  });

  test('@core a change to a started practice starts on the date it names, as a new version', async ({
    page,
  }) => {
    const state = await open(page);
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Edit Box breathing' }).click();
    await expect(
      live.getByText(`Changes apply from ${shown(NEXT)}; the days before stay as Ana Ruiz has them.`),
    ).toBeVisible();
    await expect(live.getByLabel('How often')).toHaveValue('weekdays');
    await live.getByLabel('How often').selectOption('times_per_week');
    await live.getByLabel('Times a week').selectOption('3');
    await live.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(said(page)).toHaveText(`Box breathing changes from ${shown(NEXT)}.`);
    const call = state.writes[0];
    expect(call?.path).toBe('revise_programme_item');
    expect(call?.body).toMatchObject({
      item: 'i-box',
      practice: 'p-box',
      cadence: 'times_per_week',
      days_of_week: null,
      times_per_week: 3,
      time_of_day: 'anytime',
    });
    expect((call?.body as { new_id: string }).new_id).toMatch(UUID);
    // The new version keeps its place and says when it starts (the client's today is earlier).
    await expect(titles(page, 'Calm start')).toHaveText(['Sun salutation', 'Box breathing', 'Hip circles']);
    await expect(live.locator('.programme-item-when').nth(1)).toHaveText(
      NEXT > TODAY ? `3 times a week · Anytime · from ${shown(NEXT)}` : '3 times a week · Anytime',
    );
    await expect(live.getByRole('button', { name: 'Edit Box breathing' })).toBeFocused();
  });

  test('an unchanged form just closes, and a draft’s practice changes in place', async ({ page }) => {
    const state = await open(page);
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Edit Sun salutation' }).click();
    await live.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(live.getByRole('button', { name: 'Edit Sun salutation' })).toBeFocused();
    expect(state.writes).toEqual([]);

    const draft = section(page, 'Spring');
    await draft.getByRole('button', { name: 'Edit Body scan' }).click();
    await expect(
      draft.getByText('It hasn’t started, so the change applies from its first day.'),
    ).toBeVisible();
    await draft.getByLabel('Time of day').selectOption('morning');
    await draft.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(said(page)).toHaveText('Body scan changed.');
    await expect(draft.locator('.programme-item-when')).toHaveText('Every day · Morning');
    expect(state.items.filter((i) => i.programme_id === 'prog-draft')).toHaveLength(1);
  });

  test('@core removing a started practice stops it on the date it names', async ({ page }) => {
    const state = await open(page);
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Remove Hip circles' }).click();
    await expect(
      live.getByText(
        `Hip circles comes off the programme from ${shown(NEXT)}; the days before stay as they are.`,
      ),
    ).toBeVisible();
    await expect(live.getByRole('button', { name: 'Keep it' })).toBeFocused();
    await live.getByRole('button', { name: 'Keep it' }).click();
    await expect(live.getByRole('button', { name: 'Edit Hip circles' })).toBeFocused();
    expect(state.writes).toEqual([]);

    await live.getByRole('button', { name: 'Remove Hip circles' }).click();
    await live.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(said(page)).toHaveText('Hip circles removed.');
    await expect(titles(page, 'Calm start')).toHaveText(['Sun salutation', 'Box breathing']);
    expect(state.writes).toEqual([{ method: 'POST', path: 'end_programme_item', body: { item: 'i-hip' } }]);
    expect(state.items.find((i) => i.id === 'i-hip')?.valid_to).toBe(NEXT);
  });

  test('reorders with the buttons, keeping focus, and by dragging', async ({ page }) => {
    const state = await open(page);
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Move Sun salutation down' }).click();
    await expect(titles(page, 'Calm start')).toHaveText(['Box breathing', 'Sun salutation', 'Hip circles']);
    await expect(said(page)).toHaveText('Sun salutation moved to 2 of 3.');
    await expect(live.getByRole('button', { name: 'Move Sun salutation down' })).toBeFocused();
    // One update per item whose place changed, sent together.
    expect(state.writes.map((w) => [w.id, w.body]).sort()).toEqual([
      ['i-box', { sort_order: 0 }],
      ['i-sun', { sort_order: 1 }],
    ]);

    // At the bottom its "down" is disabled, so "up" keeps focus.
    await live.getByRole('button', { name: 'Move Sun salutation down' }).click();
    await expect(titles(page, 'Calm start')).toHaveText(['Box breathing', 'Hip circles', 'Sun salutation']);
    await expect(live.getByRole('button', { name: 'Move Sun salutation up' })).toBeFocused();

    await live
      .locator('.programme-item')
      .filter({ hasText: 'Sun salutation' })
      .dragTo(live.locator('.programme-item').filter({ hasText: 'Box breathing' }));
    await expect(titles(page, 'Calm start')).toHaveText(['Sun salutation', 'Box breathing', 'Hip circles']);
    await expect(said(page)).toHaveText('Sun salutation moved to 1 of 3.');
    expect(
      Object.fromEntries(
        state.items
          .filter((i) => i.valid_to === null && i.programme_id === 'prog-live')
          .map((i) => [i.id, i.sort_order]),
      ),
    ).toEqual({
      'i-sun': 0,
      'i-box': 1,
      'i-hip': 2,
    });
  });

  test('a refused reorder puts back what the database holds', async ({ page }) => {
    await open(page, { answers: [{ code: '42501' }, { code: '42501' }] });
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Move Sun salutation down' }).click();
    await expect(
      live.getByText(
        'That didn’t save: the programme had changed. It’s been reloaded, so check it and try again.',
      ),
    ).toBeVisible();
    // Neither write landed: the list goes back to what the database holds.
    await expect(titles(page, 'Calm start')).toHaveText(['Sun salutation', 'Box breathing', 'Hip circles']);
  });

  test('a move queued behind a refused one writes nothing', async ({ page }) => {
    const state = await open(page, { answers: [{ code: '42501' }, { code: '42501' }] });
    // The first move's writes wait until the second move has been pressed.
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`${BACKEND}/rest/v1/programme_items*`, async (route) => {
      if (route.request().method() === 'PATCH') await gate;
      await route.fallback();
    });
    const live = section(page, 'Calm start');
    const down = live.getByRole('button', { name: 'Move Sun salutation down' });
    await down.click();
    await down.click();
    await expect(titles(page, 'Calm start')).toHaveText(['Box breathing', 'Hip circles', 'Sun salutation']);
    release();
    await expect(
      live.getByText(
        'That didn’t save: the programme had changed. It’s been reloaded, so check it and try again.',
      ),
    ).toBeVisible();
    await expect(titles(page, 'Calm start')).toHaveText(['Sun salutation', 'Box breathing', 'Hip circles']);
    // Only the first move's two writes were sent; the second, worked out from them, never was.
    expect(state.writes).toHaveLength(2);
    expect(
      state.items
        .filter((i) => i.programme_id === 'prog-live' && i.valid_to === null)
        .map((i) => [i.id, i.sort_order]),
    ).toEqual([
      ['i-sun', 0],
      ['i-box', 1],
      ['i-hip', 2],
    ]);
  });

  test('@core starting the draft ends the live programme today', async ({ page }) => {
    const state = await open(page);
    const draft = section(page, 'Spring');
    await draft.getByRole('button', { name: 'Start this programme' }).click();
    await expect(
      draft.getByText(
        `Starting “Spring” ends “Calm start” today: what’s still undone on it today can’t be ticked after that. Its practices begin on ${shown(date(41))}; until then Ana Ruiz has none.`,
      ),
    ).toBeVisible();
    await expect(draft.getByRole('button', { name: 'Keep editing' })).toBeFocused();
    await draft.getByRole('button', { name: 'Start it' }).click();
    await expect(said(page)).toHaveText('“Spring” is now the live programme.');
    expect(state.writes).toEqual([
      { method: 'POST', path: 'start_programme', body: { programme: 'prog-draft' } },
    ]);
    await expect(section(page, 'Spring')).toContainText('Live');
    await expect(section(page, 'Calm start')).toHaveCount(0);
    await expect(page.locator('.programme-past summary')).toHaveText('Past programmes (2)');
    // With no draft left, the next one can be written.
    await expect(page.getByRole('button', { name: 'Write the next programme' })).toBeVisible();
  });

  test('a draft can’t start empty, over, or before the client’s today', async ({ page }) => {
    await open(page, {
      programmes: [
        { id: 'prog-draft', title: 'Spring', starts_on: date(-1), ends_on: date(30), status: 'draft' },
      ],
      items: [],
    });
    const draft = section(page, 'Spring');
    await expect(draft.getByRole('button', { name: 'Start this programme' })).toBeDisabled();
    await expect(draft.getByRole('button', { name: 'Start this programme' })).toHaveAccessibleDescription(
      'Its start date has passed: move it to today or later to start it.',
    );
    await draft.getByRole('button', { name: 'Edit title and dates' }).click();
    await draft.getByLabel('Starts').fill(TODAY);
    await draft.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(said(page)).toHaveText('“Spring” saved.');
    await expect(draft.getByRole('button', { name: 'Start this programme' })).toHaveAccessibleDescription(
      'Add a practice before starting it.',
    );
  });

  test('@core writes a first programme as a draft', async ({ page }) => {
    const state = await open(page, { programmes: [], items: [], summary: { programme_id: null } });
    await expect(page.getByText('No programme yet')).toBeVisible();
    await page.getByRole('button', { name: 'Write a programme' }).click();
    const form = page.getByRole('region', { name: 'New programme' });
    await expect(form.getByLabel('Starts')).toHaveValue(TODAY);
    await expect(form.getByLabel('Ends')).toHaveValue(date(55));
    await form.getByRole('button', { name: 'Create draft' }).click();
    await expect(form.getByLabel('Title')).toBeFocused();
    await expect(form.getByText('Give it a title.')).toBeVisible();
    await form.getByLabel('Ends').fill(date(-1));
    await form.getByLabel('Title').fill('  First steps ');
    await form.getByRole('button', { name: 'Create draft' }).click();
    await expect(form.getByText('End it on or after its start.')).toBeVisible();
    await form.getByLabel('Ends').fill(date(27));
    await form.getByRole('button', { name: 'Create draft' }).click();

    await expect(said(page)).toHaveText('Draft “First steps” created.');
    const draft = section(page, 'First steps');
    await expect(draft).toContainText('Draft');
    await expect(draft.getByText('No practices yet.')).toBeVisible();
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0]?.body).toMatchObject({
      title: 'First steps',
      starts_on: TODAY,
      ends_on: date(27),
      coach_id: COACH_ID,
      client_id: CLIENT,
    });
    expect((state.writes[0]?.body as { id: string }).id).toMatch(UUID);
    await draft.getByRole('button', { name: 'Add a practice' }).click();
    await expect(draft.getByText('Nothing reaches Ana Ruiz until you start the programme.')).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('the next programme starts the day after the live one ends, not over it', async ({ page }) => {
    await open(page, {
      programmes: [
        { id: 'prog-live', title: 'Calm start', starts_on: date(-20), ends_on: date(40), status: 'active' },
      ],
      items: [],
    });
    await page.getByRole('button', { name: 'Write the next programme' }).click();
    const form = page.getByRole('region', { name: 'New programme' });
    await expect(form.getByLabel('Starts')).toHaveValue(date(41));
    await expect(form.getByLabel('Ends')).toHaveValue(date(41 + 55));
  });

  test('a live programme already past its end: the next one starts today', async ({ page }) => {
    await open(page, {
      programmes: [
        { id: 'prog-live', title: 'Calm start', starts_on: date(-60), ends_on: date(-2), status: 'active' },
      ],
      items: [],
    });
    await page.getByRole('button', { name: 'Write the next programme' }).click();
    await expect(page.getByRole('region', { name: 'New programme' }).getByLabel('Starts')).toHaveValue(TODAY);
  });

  test('a started programme keeps its start; its title and end change', async ({ page }) => {
    const state = await open(page);
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Edit title and dates' }).click();
    await expect(live.getByLabel('Starts')).toHaveAttribute('readonly', '');
    await expect(live.getByText('It has started, so it keeps its start date.')).toBeVisible();
    await live.getByLabel('Ends').fill(date(-1));
    await live.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(live.getByText('It can’t end before today.')).toBeVisible();
    await live.getByLabel('Title').fill('Calm and steady');
    await live.getByLabel('Ends').fill(date(60));
    await live.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(said(page)).toHaveText('“Calm and steady” saved.');
    expect(state.writes).toEqual([
      {
        method: 'PATCH',
        path: 'programmes',
        id: 'prog-live',
        // Only what changed: the start, unchanged, isn't sent.
        body: { title: 'Calm and steady', ends_on: date(60) },
      },
    ]);
    await expect(
      section(page, 'Calm and steady').getByRole('button', { name: 'Edit title and dates' }),
    ).toBeFocused();
  });

  test('a live programme not started yet moves its start only to today or later', async ({ page }) => {
    await open(page, {
      programmes: [
        { id: 'prog-live', title: 'Calm start', starts_on: date(3), ends_on: date(40), status: 'active' },
      ],
      items: [],
    });
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Edit title and dates' }).click();
    await expect(live.getByLabel('Starts')).not.toHaveAttribute('readonly', '');
    await live.getByLabel('Starts').fill(date(-1));
    await live.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(live.getByText('It can’t start before today.')).toBeVisible();
    await expect(live.getByLabel('Starts')).toBeFocused();
  });

  test('deletes a draft after asking', async ({ page }) => {
    const state = await open(page);
    const draft = section(page, 'Spring');
    await draft.getByRole('button', { name: 'Delete draft' }).click();
    await expect(draft.getByText('Delete “Spring” and its practices?')).toBeVisible();
    await draft.getByRole('button', { name: 'Keep it' }).click();
    await expect(draft.getByRole('button', { name: 'Delete draft' })).toBeFocused();
    await draft.getByRole('button', { name: 'Delete draft' }).click();
    await draft.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(said(page)).toHaveText('Draft “Spring” deleted.');
    await expect(section(page, 'Spring')).toHaveCount(0);
    expect(state.writes).toEqual([{ method: 'DELETE', path: 'programmes', body: null, id: 'prog-draft' }]);
  });

  test('says when a write didn’t reach the database, or was refused', async ({ page }) => {
    const state = await open(page, { answers: ['network', { code: '23514' }] });
    const draft = section(page, 'Spring');
    await draft.getByRole('button', { name: 'Start this programme' }).click();
    await draft.getByRole('button', { name: 'Start it' }).click();
    await expect(
      draft.getByText('No answer came back, so it may or may not have saved. Check the list and try again.'),
    ).toBeVisible();
    await draft.getByRole('button', { name: 'Start it' }).click();
    await expect(
      draft.getByText(
        'That didn’t save: the programme had changed. It’s been reloaded, so check it and try again.',
      ),
    ).toBeVisible();
    expect(state.writes.map((w) => w.path)).toEqual(['start_programme', 'start_programme']);
    await expect(section(page, 'Spring')).toContainText('Draft');
  });

  test('when coaching has ended the programme is read-only', async ({ page }) => {
    await open(page, { summary: { status: 'ended', ended_at: `${date(-2)}T00:00:00Z` } });
    await expect(
      page.getByText('Coaching has ended, so the programme can be read but not changed.'),
    ).toBeVisible();
    await expect(titles(page, 'Calm start')).toHaveText(['Sun salutation', 'Box breathing', 'Hip circles']);
    await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);
    await expect(page.locator('.programme-grip')).toHaveCount(0);
  });

  test('after a lost answer, the next practice added is its own', async ({ page }) => {
    const state = await open(page, { answers: ['lost'] });
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Add a practice' }).click();
    await expect(live.getByLabel('Practice')).toBeFocused();
    await live.getByLabel('Practice').selectOption('p-scan');
    await live.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(
      live.getByText('No answer came back, so it may or may not have saved. Check the list and try again.'),
    ).toBeVisible();
    // It had saved: the list shows it. The coach cancels and adds another.
    await expect(titles(page, 'Calm start')).toHaveText([
      'Sun salutation',
      'Box breathing',
      'Hip circles',
      'Body scan',
    ]);
    await live.getByRole('button', { name: 'Cancel' }).click();
    await live.getByRole('button', { name: 'Add a practice' }).click();
    await live.getByLabel('Practice').selectOption('p-sun');
    await live.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(said(page)).toHaveText('Sun salutation added.');
    await expect(titles(page, 'Calm start')).toHaveText([
      'Sun salutation',
      'Box breathing',
      'Hip circles',
      'Body scan',
      'Sun salutation',
    ]);
    expect(state.writes.map((w) => w.path)).toEqual(['programme_items', 'programme_items']);
    expect((state.writes[0]?.body as Item).id).not.toBe((state.writes[1]?.body as Item).id);
  });

  test('a change sent again lands once; a different one after a lost answer is never taken for it', async ({
    page,
  }) => {
    const state = await open(page, { answers: ['lost', 'lost'] });
    const live = section(page, 'Calm start');
    // The answer is lost and the refresh fails too: the form stays open, the list as it was.
    state.failLoads = 2;
    await live.getByRole('button', { name: 'Edit Box breathing' }).click();
    await live.getByLabel('How often').selectOption('times_per_week');
    await live.getByLabel('Times a week').selectOption('3');
    await live.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      live.getByText('No answer came back, so it may or may not have saved. Check the list and try again.'),
    ).toBeVisible();
    await expect(page.getByText('This didn’t refresh, so it may be out of date.')).toBeVisible();
    // Sent again as it was: the same new version, found.
    state.failLoads = 2;
    await live.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => state.writes.length).toBe(2);
    await expect(
      live.getByText('No answer came back, so it may or may not have saved. Check the list and try again.'),
    ).toBeVisible();
    // A different change: a new id, and the database says the old version already stops. The
    // refresh replaces the row (and its form) with the version made first, so the page says so.
    await live.getByLabel('Times a week').selectOption('4');
    await live.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(said(page)).toHaveText(
      'That didn’t save: the programme had changed. It’s been reloaded, so check it and try again.',
    );
    await expect(page.getByRole('heading', { level: 2, name: 'Calm start' })).toBeFocused();
    await expect(page.getByText('This didn’t refresh, so it may be out of date.')).toHaveCount(0);
    expect(state.writes).toHaveLength(3);
    const ids = state.writes.map((w) => (w.body as { new_id: string }).new_id);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(state.items.filter((i) => i.practice_id === 'p-box')).toHaveLength(2);
    // The refresh brings the version made first: 3 times a week, from its date.
    await expect(live.locator('.programme-item-when').nth(1)).toContainText('3 times a week');
  });

  test('two quick moves land in order', async ({ page }) => {
    const state = await open(page);
    const live = section(page, 'Calm start');
    const down = live.getByRole('button', { name: 'Move Sun salutation down' });
    await down.click();
    await down.click();
    await expect(titles(page, 'Calm start')).toHaveText(['Box breathing', 'Hip circles', 'Sun salutation']);
    await expect(live.getByRole('button', { name: 'Move Sun salutation up' })).toBeFocused();
    await expect
      .poll(() =>
        Object.fromEntries(
          state.items
            .filter((i) => i.valid_to === null && i.programme_id === 'prog-live')
            .map((i) => [i.id, i.sort_order]),
        ),
      )
      .toEqual({ 'i-box': 0, 'i-hip': 1, 'i-sun': 2 });
  });

  test('dragging a row down puts it below the row it is dropped on', async ({ page }) => {
    await open(page);
    const live = section(page, 'Calm start');
    await live
      .locator('.programme-item')
      .filter({ hasText: 'Sun salutation' })
      .dragTo(live.locator('.programme-item').filter({ hasText: 'Hip circles' }));
    await expect(titles(page, 'Calm start')).toHaveText(['Box breathing', 'Hip circles', 'Sun salutation']);
    await expect(said(page)).toHaveText('Sun salutation moved to 3 of 3.');
  });

  test('focus: forms take it as they open, and it lands where the work left off', async ({ page }) => {
    await open(page, {
      programmes: [PROGRAMMES[1] as Programme],
      items: [item('i-sun', 'prog-live', 'p-sun', { valid_from: date(1) })],
    });
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Edit title and dates' }).click();
    await expect(live.getByLabel('Title')).toBeFocused();
    await live.getByRole('button', { name: 'Cancel' }).click();
    await expect(live.getByRole('button', { name: 'Edit title and dates' })).toBeFocused();
    await live.getByRole('button', { name: 'Edit Sun salutation' }).click();
    await expect(live.getByLabel('Practice')).toBeFocused();
    await live.getByRole('button', { name: 'Cancel' }).click();
    // The last practice taken out: focus moves on to adding one.
    await live.getByRole('button', { name: 'Remove Sun salutation' }).click();
    await live.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(live.getByText('No practices yet.')).toBeVisible();
    await expect(live.getByRole('button', { name: 'Add a practice' })).toBeFocused();

    // A new draft: its heading takes focus; started, it keeps it; deleted, the page's title does.
    await page.getByRole('button', { name: 'Write the next programme' }).click();
    const form = page.getByRole('region', { name: 'New programme' });
    await expect(form.getByLabel('Title')).toBeFocused();
    await form.getByLabel('Title').fill('Spring');
    await form.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Spring' })).toBeFocused();
    await section(page, 'Spring').getByRole('button', { name: 'Delete draft' }).click();
    await section(page, 'Spring').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz’s programme' })).toBeFocused();
  });

  test('a first programme starts with no gap, and its heading keeps focus', async ({ page }) => {
    const state = await open(page, {
      programmes: [
        { id: 'prog-draft', title: 'Spring', starts_on: TODAY, ends_on: date(40), status: 'draft' },
      ],
      items: [item('i-scan', 'prog-draft', 'p-scan', { valid_from: TODAY })],
      summary: { programme_id: null },
    });
    const draft = section(page, 'Spring');
    await draft.getByRole('button', { name: 'Start this programme' }).click();
    await expect(draft.getByText('Ana Ruiz sees “Spring” once it starts.', { exact: true })).toBeVisible();
    await draft.getByRole('button', { name: 'Start it' }).click();
    await expect(said(page)).toHaveText('“Spring” is now the live programme.');
    await expect(page.getByRole('heading', { level: 2, name: 'Spring' })).toBeFocused();
    expect(state.programmes[0]?.status).toBe('active');
  });

  test('a draft moved to start sooner takes its practices along', async ({ page }) => {
    const state = await open(page);
    const draft = section(page, 'Spring');
    await draft.getByRole('button', { name: 'Edit title and dates' }).click();
    await draft.getByLabel('Starts').fill(date(1));
    await draft.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(said(page)).toHaveText('“Spring” saved.');
    expect(state.items.find((i) => i.id === 'i-scan')?.valid_from).toBe(date(1));
    await draft.getByRole('button', { name: 'Start this programme' }).click();
    await expect(draft.getByText(`Its practices begin on ${shown(date(1))}`, { exact: false })).toBeVisible();
  });

  test('once coaching has ended, the last programme is there to read', async ({ page }) => {
    await open(page, {
      programmes: PROGRAMMES.filter((p) => p.id !== 'prog-draft').map((p) =>
        p.id === 'prog-live' ? { ...p, ends_on: date(-2), status: 'ended' } : p,
      ),
      summary: { status: 'ended', ended_at: `${date(-2)}T00:00:00Z`, programme_id: null },
    });
    await expect(page.getByText('No programme yet')).toHaveCount(0);
    const last = section(page, 'Calm start');
    await expect(last).toContainText('Ended');
    await expect(titles(page, 'Calm start')).toHaveText(['Sun salutation', 'Box breathing', 'Hip circles']);
    await expect(page.locator('.programme-past summary')).toHaveText('Past programme (1)');
    await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);
    await noSeriousAxeViolations(page);
  });

  test('a save sends only what changed, so a new title leaves the dates alone', async ({ page }) => {
    const state = await open(page);
    const live = section(page, 'Calm start');
    await live.getByRole('button', { name: 'Edit title and dates' }).click();
    await live.getByLabel('Title').fill('Calm start, part one');
    await live.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(said(page)).toHaveText('“Calm start, part one” saved.');
    expect(state.writes.map((w) => w.body)).toEqual([{ title: 'Calm start, part one' }]);
  });

  test('in Spanish', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await open(page, { heading: 'Programa de Ana Ruiz' });
    const live = section(page, 'Calm start');
    await expect(live).toContainText('En curso');
    await expect(titles(page, 'Calm start')).toHaveText([
      'Saludo al sol',
      'Respiración cuadrada',
      'Círculos de cadera',
    ]);
    await expect(live.locator('.programme-item-when').first()).toHaveText('Todos los días · Mañana');
    await live.getByRole('button', { name: 'Quitar Círculos de cadera' }).click();
    await expect(
      live.getByText(
        `Círculos de cadera sale del programa el ${shown(NEXT, 'es')}; los días anteriores quedan como están.`,
      ),
    ).toBeVisible();
    await noSeriousAxeViolations(page);
  });
});
