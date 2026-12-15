import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BACKEND, blockBackend, signIn } from './session';

// Today (brief §8) against routed Supabase answers: the list, a tick and how it felt, undo,
// partly done, rest days and an offline tick. Every call is routed; anything else is refused.

test.use({ serviceWorkers: 'block' });

const ZONE = 'Europe/London';
const isoDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(d);
const plusDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const item = (id: string, over: Record<string, unknown> = {}) => ({
  item_id: id,
  programme_id: 'p1',
  practice_id: `pr-${id}`,
  type: 'breathwork',
  title_en: 'Box breathing',
  title_es: 'Respiración cuadrada',
  instructions_en: 'Breathe in for four, hold for four.',
  instructions_es: 'Inhala en cuatro, sostén en cuatro.',
  duration_min: 5,
  media_url: null,
  time_of_day: 'morning',
  sort_order: 1,
  cadence: 'daily',
  status: null,
  rest_day: false,
  ...over,
});

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface Seen {
  requests: { method: string; path: string; body: unknown }[];
}

/**
 * Routes what Today reads and writes, keeping the server's state so a refetch after a sync sees
 * what was written. `ticks` answers record_completion (default: store it and answer 200).
 */
async function routeToday(
  page: Page,
  {
    items = [
      item('a'),
      item('b', { type: 'yoga', title_en: 'Sun salutation', time_of_day: 'evening', duration_min: 20 }),
    ],
    ticks,
  }: { items?: ReturnType<typeof item>[]; ticks?: (route: Route) => Promise<void> } = {},
) {
  const today = isoDay(new Date());
  const seen: Seen = { requests: [] };
  const status = new Map<string, string>();
  let rest = false;
  await blockBackend(page);
  const log = (req: Request) => {
    const url = new URL(req.url());
    seen.requests.push({ method: req.method(), path: url.pathname, body: req.postDataJSON() as unknown });
  };
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, { full_name: 'Ana López', timezone: ZONE }));
  await page.route(
    `${BACKEND}/rest/v1/programmes*`,
    json(200, [{ starts_on: plusDays(today, -2), ends_on: plusDays(today, 87) }]),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, (route) =>
    json(
      200,
      items.map((i) => ({ ...i, status: status.get(i.item_id) ?? i.status, rest_day: rest })),
    )(route),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, async (route) => {
    log(route.request());
    if (ticks) return ticks(route);
    const body = route.request().postDataJSON() as { item: string; status: string };
    if (status.get(body.item) !== 'done') status.set(body.item, body.status);
    await json(200, {})(route);
  });
  await page.route(`${BACKEND}/rest/v1/completions*`, async (route) => {
    log(route.request());
    const itemId = new URL(route.request().url()).searchParams.get('programme_item_id')?.replace('eq.', '');
    if (route.request().method() === 'GET') return json(200, { id: 7 })(route);
    if (itemId) status.delete(itemId);
    await route.fulfill({ status: 204 });
  });
  await page.route(`${BACKEND}/rest/v1/feedback*`, async (route) => {
    log(route.request());
    await route.fulfill({ status: 201 });
  });
  await page.route(`${BACKEND}/rest/v1/rest_days*`, async (route) => {
    log(route.request());
    rest = route.request().method() === 'POST';
    await route.fulfill({ status: rest ? 201 : 204 });
  });
  return { seen, today };
}

const card = (page: Page, name: RegExp | string) =>
  page.getByRole('button', { name, exact: false }).filter({ has: page.locator('.practice-title') });

test.describe('Today @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('greets the client and lists what is due, with the programme day and the orbit', async ({ page }) => {
    await routeToday(page);
    await page.goto('/today');
    await expect(
      page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Ana$/ }),
    ).toBeVisible();
    await expect(page.getByText('Day 3 of 90')).toBeAttached();
    await expect(page.getByText('DAY 3 · 90')).toBeVisible();
    await expect(page.getByRole('img', { name: '0 of 2 practices done today' })).toBeVisible();
    await expect(card(page, 'Box breathing')).toContainText('5 minutes · Morning');
    await expect(card(page, 'Sun salutation')).toContainText('20 minutes · Evening');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  test('a tap ticks the practice, then one tap on a feeling saves it and closes the sheet', async ({
    page,
  }) => {
    const { seen, today } = await routeToday(page);
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await box.click();

    // The sheet rises 150 ms after the tap and, being modal, hides the page behind it.
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(sheet).toBeVisible();
    const axe = await new AxeBuilder({ page })
      .include('[role="dialog"]')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(
      axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
    await sheet.getByRole('button', { name: 'Steady' }).click();
    await expect(sheet).toBeHidden();
    await expect(box).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('img', { name: '1 of 2 practices done today' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Marked as done' })).toBeVisible();

    await expect
      .poll(() => seen.requests.map((r) => `${r.method} ${r.path}`))
      .toEqual(['POST /rest/v1/rpc/record_completion', 'GET /rest/v1/completions', 'POST /rest/v1/feedback']);
    const tick = seen.requests[0]?.body as Record<string, unknown>;
    expect(tick).toMatchObject({ item: 'a', local_date: today, tz: ZONE, status: 'done' });
    expect(tick.client_generated_id).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(seen.requests[2]?.body).toMatchObject({ mood: 3, note: null });
  });

  test('a note goes with the feeling picked for it', async ({ page }) => {
    const { seen } = await routeToday(page);
    await page.goto('/today');
    await card(page, 'Box breathing').click();
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await sheet.getByRole('button', { name: 'Add a note' }).click();
    const save = sheet.getByRole('button', { name: 'Save note' });
    await expect(save).toBeDisabled();
    await sheet.getByRole('textbox', { name: 'Note for Grant' }).fill('Calmer than yesterday.');
    await sheet.getByRole('button', { name: 'Light' }).click();
    await expect(sheet.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
    await save.click();
    await expect(sheet).toBeHidden();
    await expect
      .poll(() => seen.requests.find((r) => r.path === '/rest/v1/feedback')?.body)
      .toMatchObject({ mood: 4, note: 'Calmer than yesterday.' });
  });

  test('the sheet closes itself when left alone; the tick stays', async ({ page }) => {
    await page.clock.install();
    await routeToday(page);
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await box.click();
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(sheet).toBeVisible();
    await page.clock.runFor(5100);
    await expect(sheet).toBeHidden();
    await expect(box).toHaveAttribute('aria-pressed', 'true');
  });

  test('undo takes the tick back', async ({ page }) => {
    const { seen } = await routeToday(page);
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await box.click();
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(sheet).toBeVisible();
    await page.clock.install(); // the undo offer waits for the sheet to close, then lasts 5 s
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await page.clock.runFor(4000);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(box).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(() => seen.requests.some((r) => r.method === 'DELETE' && r.path === '/rest/v1/completions'))
      .toBe(true);
  });

  test('partly done from the practice’s details, which show its instructions', async ({ page }) => {
    const { seen } = await routeToday(page);
    await page.goto('/today');
    await page.getByRole('button', { name: 'About Box breathing' }).click();
    const details = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(details).toContainText('Breathe in for four, hold for four.');
    await details.getByRole('button', { name: 'Mark as partly done' }).click();
    const feel = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(feel).toBeVisible(); // partly done is a tick too
    await page.keyboard.press('Escape');
    await expect(card(page, 'Box breathing')).toContainText('Partly done');
    await expect
      .poll(() => seen.requests.find((r) => r.path === '/rest/v1/rpc/record_completion')?.body)
      .toMatchObject({ status: 'partial' });
  });

  test('a rest day covers the whole day, and can be taken back', async ({ page }) => {
    const { seen, today } = await routeToday(page);
    await page.goto('/today');
    await page.getByRole('button', { name: 'Take a rest day' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Rest day' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Rest day' })).toBeVisible();
    await expect(card(page, 'Box breathing')).toHaveCount(0);
    await expect
      .poll(() => seen.requests.find((r) => r.method === 'POST' && r.path === '/rest/v1/rest_days')?.body)
      .toMatchObject({ local_date: today });
    await page.getByRole('button', { name: 'Back to practice' }).click();
    await expect(card(page, 'Box breathing')).toBeVisible();
    await expect
      .poll(() => seen.requests.some((r) => r.method === 'DELETE' && r.path === '/rest/v1/rest_days'))
      .toBe(true);
  });

  test('offline, a tick is kept on this device and says so', async ({ page }) => {
    await routeToday(page, { ticks: (route) => route.abort('internetdisconnected') });
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await box.click();
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(sheet).toBeVisible(); // modal: the page is hidden behind it until it closes
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(box).toHaveAttribute('aria-pressed', 'true');
    await expect(box).toHaveAccessibleDescription('Saved on this device');
  });

  test('nothing due reads calmly', async ({ page }) => {
    await routeToday(page, { items: [] });
    await page.goto('/today');
    await expect(page.getByText('No practices today. Rest is practice too.')).toBeVisible();
  });
});
