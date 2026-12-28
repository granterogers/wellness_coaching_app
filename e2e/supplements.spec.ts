import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, routeTodayReads, signIn } from './session';

// Supplements on Today (DECISIONS 2026-12-23) against routed Supabase answers: listed under the
// practices with their amount and when, ticked and unticked with the same queued writes as a
// practice (never counted in the orbit), kept on the device offline and sent once back online,
// the coach's note in the details, the safety line, and no ticking while health-data sharing is
// off. Every call is routed; anything else is refused.

test.use({ serviceWorkers: 'block' });

const ZONE = 'Europe/London';
const isoDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(d);
const plusDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const PRACTICE = {
  item_id: 'p-item',
  programme_id: 'p1',
  practice_id: 'pr-box',
  type: 'breathwork',
  title_en: 'Box breathing',
  title_es: 'Respiración cuadrada',
  instructions_en: '',
  instructions_es: '',
  duration_min: 5,
  media_url: null,
  time_of_day: 'morning',
  sort_order: 0,
  cadence: 'daily',
  status: null,
  rest_day: false,
};

const supplement = (day: string, id: string, over: Record<string, unknown> = {}) => ({
  day,
  item_id: id,
  practice_id: `pr-${id}`,
  title_en: 'Magnesium glycinate',
  title_es: 'Glicinato de magnesio',
  note_en: 'About an hour before bed, with water.',
  note_es: 'Alrededor de una hora antes de dormir, con agua.',
  amount_en: '200 mg',
  amount_es: '200 mg',
  time_of_day: 'before_bed',
  taken: false,
  ...over,
});

const consent = (granted: boolean) => [
  {
    kind: 'health_data',
    granted,
    policy_version: '2026-12',
    granted_at: '2026-12-01T10:00:00Z',
    withdrawn_at: granted ? null : '2026-12-02T10:00:00Z',
  },
];

type Sent = { method: string; path: string; body: unknown };

/** Routes Today with one practice and two supplements, keeping what was taken. */
async function routeToday(page: Page, { granted = true, rest = false } = {}) {
  /** While set, ticks fail as if the device had no connection. */
  const net = { offline: false };
  const today = isoDay(new Date());
  const taken = new Map<string, boolean>([['vit', true]]);
  const sent: Sent[] = [];
  await blockBackend(page);
  await routeTodayReads(page);
  await page.route(`${BACKEND}/rest/v1/current_consents*`, json(200, consent(granted)));
  await page.route(
    `${BACKEND}/rest/v1/programmes*`,
    json(200, [{ starts_on: plusDays(today, -2), ends_on: plusDays(today, 80) }]),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, json(200, [{ ...PRACTICE, rest_day: rest }]));
  await page.route(`${BACKEND}/rest/v1/rpc/supplement_days`, async (route) => {
    const body = route.request().postDataJSON() as { from_date: string; to_date: string };
    const rows = [
      supplement(body.from_date, 'vit', {
        title_en: 'Vitamin D3',
        title_es: 'Vitamina D3',
        note_en: '',
        note_es: '',
        amount_en: '1000 IU',
        amount_es: '1000 UI',
        time_of_day: 'with_food',
      }),
      supplement(body.from_date, 'mag'),
    ].map((r) => ({ ...r, taken: granted ? (taken.get(r.item_id) ?? false) : r.taken }));
    await json(200, rows)(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, async (route) => {
    if (net.offline) return route.abort('internetdisconnected');
    const body = route.request().postDataJSON() as { item: string; status: string };
    sent.push({ method: 'POST', path: 'record_completion', body });
    taken.set(body.item, true);
    await json(200, {})(route);
  });
  await page.route(`${BACKEND}/rest/v1/completions*`, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(200, { id: 7 })(route);
    const item = new URL(req.url()).searchParams.get('programme_item_id')?.replace('eq.', '') ?? '';
    sent.push({ method: req.method(), path: 'completions', body: item });
    taken.set(item, false);
    await route.fulfill({ status: 204 });
  });
  await page.route(`${BACKEND}/rest/v1/feedback*`, async (route) => {
    sent.push({ method: route.request().method(), path: 'feedback', body: null });
    await route.fulfill({ status: 201 });
  });
  return { sent, today, net };
}

const group = (page: Page) => page.getByRole('region', { name: 'Supplements' });
const take = (page: Page, name: string) => group(page).getByRole('button', { name: `Taken: ${name}` });

test.describe('Supplements on Today', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('@core lists them under the practices, with amount, when and the safety line', async ({ page }) => {
    await routeToday(page);
    await page.goto('/today');
    await expect(group(page)).toBeVisible();
    await expect(group(page).locator('.supplement-name')).toHaveText(['Vitamin D3', 'Magnesium glycinate']);
    await expect(group(page).locator('.supplement-detail')).toHaveText([
      '1000 IU · With food',
      '200 mg · Before bed',
    ]);
    await expect(take(page, 'Vitamin D3')).toHaveAttribute('aria-pressed', 'true');
    await expect(take(page, 'Magnesium glycinate')).toHaveAttribute('aria-pressed', 'false');
    await expect(
      group(page).getByText(
        'If you take medication or are pregnant, check with your GP or pharmacist first.',
      ),
    ).toBeVisible();
    // Not in the orbit: one practice, none done, whatever was taken.
    await expect(page.getByRole('img', { name: '0 of 1 practice done today' })).toBeVisible();
  });

  test('a tap marks one taken and a second takes it back, with no feeling sheet', async ({ page }) => {
    const { sent, today } = await routeToday(page);
    await page.goto('/today');
    const mag = take(page, 'Magnesium glycinate');
    await mag.click();
    await expect(mag).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => sent.filter((s) => s.path === 'record_completion').length).toBe(1);
    expect(sent[0]?.body).toMatchObject({ item: 'mag', status: 'done', local_date: today });
    // Still not practice.
    await expect(page.getByRole('img', { name: '0 of 1 practice done today' })).toBeVisible();

    // A second tap, after a double tap's window, takes it back.
    await page.waitForTimeout(600);
    await mag.click();
    await expect(mag).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => sent.some((s) => s.method === 'DELETE' && s.body === 'mag')).toBe(true);
    expect(sent.some((s) => s.path === 'feedback')).toBe(false);
  });

  test('offline, a tick is kept on the device and sent once back online', async ({ page }) => {
    const { sent, net } = await routeToday(page);
    await page.goto('/today');
    const mag = take(page, 'Magnesium glycinate');
    await expect(mag).toHaveAttribute('aria-pressed', 'false');
    net.offline = true;
    await mag.click();
    await expect(mag).toHaveAttribute('aria-pressed', 'true');
    await expect(mag).toHaveAccessibleDescription('Saved on this device');
    expect(sent.filter((s) => s.path === 'record_completion')).toHaveLength(0);

    // Back online: the queue replays, and the tick lands once.
    net.offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => sent.filter((s) => s.path === 'record_completion').length).toBe(1);
    await expect(mag).not.toHaveAccessibleDescription('Saved on this device');
    await expect(mag).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(500);
    expect(sent.filter((s) => s.path === 'record_completion')).toHaveLength(1);
  });

  test('the details show the coach’s note and can mark it taken', async ({ page }) => {
    const { sent } = await routeToday(page);
    await page.goto('/today');
    await group(page).locator('.supplement-open', { hasText: 'Magnesium glycinate' }).click();
    const sheet = page.getByRole('dialog', { name: 'Magnesium glycinate' });
    await expect(sheet).toContainText('200 mg · Before bed');
    await expect(sheet).toContainText('From your coach');
    await expect(sheet).toContainText('About an hour before bed, with water.');
    await expect(sheet).toContainText('check with your GP or pharmacist first');
    await sheet.getByRole('button', { name: 'Mark as taken' }).click();
    await expect(sheet).toBeHidden();
    await expect(take(page, 'Magnesium glycinate')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => sent.filter((s) => s.path === 'record_completion').length).toBe(1);
  });

  test('from the keyboard, the details take the focus, keep it, and give it back', async ({ page }) => {
    await routeToday(page);
    await page.goto('/today');
    const open = group(page).locator('.supplement-open', { hasText: 'Magnesium glycinate' });
    await open.focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Magnesium glycinate' });
    await expect(sheet).toBeFocused();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(open).toBeFocused();
  });

  test('while health-data sharing is off, they show but can’t be ticked', async ({ page }) => {
    const { sent } = await routeToday(page, { granted: false });
    await page.goto('/today');
    const mag = take(page, 'Magnesium glycinate');
    await expect(mag).toHaveAttribute('aria-disabled', 'true');
    // Playwright won't press what says it is disabled; a tap still reaches it.
    await mag.dispatchEvent('click');
    await expect(mag).toHaveAttribute('aria-pressed', 'false');
    await group(page).locator('.supplement-open', { hasText: 'Magnesium glycinate' }).click();
    const sheet = page.getByRole('dialog', { name: 'Magnesium glycinate' });
    await expect(sheet.getByRole('button', { name: 'Mark as taken' })).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(sent).toEqual([]);
  });

  test('on a rest day with sharing off, each says why it can’t be ticked', async ({ page }) => {
    await routeToday(page, { granted: false, rest: true });
    await page.goto('/today');
    const mag = take(page, 'Magnesium glycinate');
    await expect(mag).toHaveAttribute('aria-disabled', 'true');
    await expect(mag).toHaveAccessibleDescription(/Ticks are paused while health-data sharing is off/);
    await expect(take(page, 'Vitamin D3')).toHaveAccessibleDescription(/Ticks are paused/);
  });

  test('taken: the square lights with a one-off bloom, and the sheet can take it back', async ({ page }) => {
    const { sent } = await routeToday(page);
    await page.goto('/today');
    const check = take(page, 'Magnesium glycinate').locator('.supplement-check');
    await expect(check).not.toHaveAttribute('data-just-lit');
    await take(page, 'Magnesium glycinate').click();
    await expect(check).toHaveAttribute('data-taken', 'true');
    await expect(check).toHaveAttribute('data-just-lit');
    // The warm light stays; the bloom never loops.
    expect(await check.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
    expect(await check.evaluate((el) => getComputedStyle(el).animationIterationCount)).toBe('1');
    await page.waitForTimeout(600);
    await group(page).locator('.supplement-open', { hasText: 'Magnesium glycinate' }).click();
    const sheet = page.getByRole('dialog', { name: 'Magnesium glycinate' });
    await sheet.getByRole('button', { name: 'Mark as not taken' }).click();
    await expect(sheet).toBeHidden();
    await expect(take(page, 'Magnesium glycinate')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => sent.some((s) => s.method === 'DELETE' && s.body === 'mag')).toBe(true);
  });

  test('each is its own card, lined up with the practice cards', async ({ page }) => {
    await routeToday(page);
    await page.goto('/today');
    const practice = page.locator('.today-list .practice').first();
    const point = page.locator('.today-list .practice-point').first();
    const cards = group(page).locator('.supplement');
    await expect(cards).toHaveCount(2);
    const p = await practice.boundingBox();
    const pt = await point.boundingBox();
    const [a, b] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()];
    const sq = await cards.nth(0).locator('.supplement-check').boundingBox();
    if (!p || !pt || !a || !b || !sq) throw new Error('not laid out');
    // Same width and edge as a practice card, 12 px apart, the square on the point's column.
    expect(Math.abs(a.x - p.x)).toBeLessThan(1);
    expect(Math.abs(a.width - p.width)).toBeLessThan(1);
    expect(Math.round(b.y - (a.y + a.height))).toBe(12);
    expect(Math.abs(sq.x + sq.width / 2 - (pt.x + pt.width / 2))).toBeLessThan(1.5);
  });

  test('in Spanish', async ({ page }) => {
    await routeToday(page);
    await page.goto('/today?lang=es');
    const grupo = page.getByRole('region', { name: 'Suplementos' });
    await expect(grupo.locator('.supplement-detail')).toHaveText([
      '1000 UI · Con comida',
      '200 mg · Antes de dormir',
    ]);
    await expect(
      grupo.getByText(
        'Si tomas medicación o estás embarazada, consúltalo antes con tu médico o farmacéutico.',
      ),
    ).toBeVisible();
  });
});
