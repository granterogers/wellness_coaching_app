import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, signIn } from './session';

// Writes the server refuses for good (PROGRESS: Today and Week): the queue drops them and the
// screen goes back to the server's view, so it says why in a calm status line. Week doesn't offer
// the reflection while logging is closed. Every call is routed; anything else is refused.

test.use({ serviceWorkers: 'block' });

const ZONE = 'Europe/London';
const DAY_MS = 24 * 3600 * 1000;
const isoDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(d);
const plusDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

// The answers PostgREST gives for the guards and policies (supabase/migrations).
const RLS = (table: string) =>
  json(403, { code: '42501', message: `new row violates row-level security policy for table "${table}"` });
const RESTS_USED = json(400, { code: '23514', message: 'the rest days for that week are used' });
const NOT_IN_PROGRAMME = (day: string) =>
  json(400, { code: '23514', message: `that practice isn't in your programme on ${day}` });

const practice = {
  item_id: 'a',
  programme_id: 'p1',
  practice_id: 'pr-a',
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
};

/** Routes what Today reads; ticks and rest days answer as given (refusals: nothing is stored). */
async function routeToday(
  page: Page,
  { ticks, rests }: { ticks?: (route: Route) => Promise<void>; rests?: (route: Route) => Promise<void> },
) {
  const today = isoDay(new Date());
  const sent = { ticks: 0, rests: 0 };
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, { full_name: 'Ana López', timezone: ZONE }));
  await page.route(
    `${BACKEND}/rest/v1/programmes*`,
    json(200, [{ starts_on: plusDays(today, -2), ends_on: plusDays(today, 87) }]),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, json(200, [practice]));
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, async (route) => {
    sent.ticks++;
    await (ticks ?? json(200, {}))(route);
  });
  await page.route(`${BACKEND}/rest/v1/rest_days*`, async (route) => {
    sent.rests++;
    await (rests ?? ((r: Route) => r.fulfill({ status: 201 })))(route);
  });
  return { today, sent };
}

const card = (page: Page, name: RegExp | string) =>
  page.getByRole('button', { name, exact: false }).filter({ has: page.locator('.practice-title') });

test.describe('Refused writes on Today', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('a rest day past the weekly allowance says so, and the day goes back to its practices', async ({
    page,
  }) => {
    const { sent } = await routeToday(page, { rests: RESTS_USED });
    await page.goto('/today');
    await page.getByRole('button', { name: 'Take a rest day' }).click();

    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'You’ve used this week’s rest days. This one wasn’t saved.' }),
    ).toBeVisible();
    expect(sent.rests).toBe(1);
    // Back to the server's view: the practice and the rest-day button, no undo to offer.
    await expect(card(page, /Box breathing/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Take a rest day' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  });

  test('a tick refused once logging has closed says so, and the practice stays not done', async ({
    page,
  }) => {
    await routeToday(page, { ticks: RLS('completions') });
    await page.goto('/today');
    await card(page, /Box breathing/).click();

    await expect(
      page.getByRole('status').filter({ hasText: 'Logging is closed for now, so this wasn’t saved.' }),
    ).toBeVisible();
    await expect(page.getByRole('img', { name: '0 of 1 practice done today' })).toBeVisible();
    // The feeling sheet doesn't stay up for a tick that didn't land.
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a tick on a practice no longer in the programme says the programme has changed', async ({ page }) => {
    const today = isoDay(new Date());
    await routeToday(page, { ticks: NOT_IN_PROGRAMME(today) });
    await page.goto('/today');
    await card(page, /Box breathing/).click();

    await expect(
      page.getByRole('status').filter({ hasText: 'Your programme has changed, so this wasn’t saved.' }),
    ).toBeVisible();
    await expect(page.getByRole('img', { name: '0 of 1 practice done today' })).toBeVisible();
  });

  test.describe('in Spanish', () => {
    test.use({ locale: 'es-ES' });

    test('a rest day past the weekly allowance says so', async ({ page }) => {
      await routeToday(page, { rests: RESTS_USED });
      await page.goto('/today');
      await page.getByRole('button', { name: 'Tomar un día de descanso' }).click();

      await expect(
        page
          .getByRole('status')
          .filter({ hasText: 'Ya usaste los días de descanso de esta semana. Este no se guardó.' }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Tomar un día de descanso' })).toBeVisible();
    });
  });
});

/** 10:00 UTC on the latest Friday that has already passed (the reflection opens on Fridays). */
function lastFriday(): Date {
  const d = new Date();
  d.setUTCHours(10, 0, 0, 0);
  const iso = ((d.getUTCDay() + 6) % 7) + 1;
  let t = d.getTime() - ((iso - 5 + 7) % 7) * DAY_MS;
  if (t > Date.now()) t -= 7 * DAY_MS;
  return new Date(t);
}

/** Routes what Week reads (an empty week) and the client's consents; reflections answer as given. */
async function routeWeek(
  page: Page,
  { reflections, healthGranted }: { reflections?: (route: Route) => Promise<void>; healthGranted?: boolean },
) {
  const writes: string[] = [];
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, { full_name: 'Ana López', timezone: ZONE }));
  await page.route(`${BACKEND}/rest/v1/rpc/week_items`, json(200, []));
  await page.route(
    `${BACKEND}/rest/v1/rpc/consistency`,
    json(200, [{ practised_days: 0, scheduled_days: 0 }]),
  );
  await page.route(`${BACKEND}/rest/v1/completions*`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/rest_days*`, json(200, []));
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json(200, { reminders_enabled: true, theme: 'system' }),
  );
  await page.route(
    `${BACKEND}/rest/v1/current_consents*`,
    json(
      200,
      healthGranted === undefined
        ? []
        : [
            {
              kind: 'health_data',
              granted: healthGranted,
              policy_version: '2026-12',
              granted_at: '2026-12-01T10:00:00Z',
              withdrawn_at: healthGranted ? null : '2026-12-02T10:00:00Z',
            },
          ],
    ),
  );
  let stored: unknown = null;
  await page.route(`${BACKEND}/rest/v1/reflections*`, async (route) => {
    const method = route.request().method();
    if (method === 'GET') return json(200, stored ? [stored] : [])(route);
    writes.push(method);
    // No reflection yet this week (and, with logging closed, RLS hides any from the update).
    if (method === 'PATCH') return json(200, [])(route);
    if (reflections) return reflections(route);
    stored = route.request().postDataJSON();
    await route.fulfill({ status: 201 });
  });
  return { writes };
}

test.describe('Refused writes on Week', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.clock.install({ time: lastFriday() });
  });

  test('a reflection refused once logging has closed says so, and the form goes', async ({ page }) => {
    const { writes } = await routeWeek(page, { reflections: RLS('reflections'), healthGranted: true });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    await expect(form).toBeVisible();
    await page.getByRole('button', { name: 'Steady' }).click();
    await page.getByLabel('Your reflection').fill('A calm week.');
    await page.getByRole('button', { name: 'Save reflection' }).click();

    await expect(
      page.getByRole('status').filter({ hasText: 'Logging is closed for now, so this wasn’t saved.' }),
    ).toBeVisible();
    await expect(form).toHaveCount(0);
    expect(writes).toEqual(['PATCH', 'POST']);
    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
  });

  test('the reflection is not offered while the health-data consent is withdrawn', async ({ page }) => {
    const { writes } = await routeWeek(page, { healthGranted: false });
    await page.goto('/week');
    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'How was your week?' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save reflection' })).toHaveCount(0);
    expect(writes).toEqual([]);
  });

  test('with the consent given, the reflection is offered and saves', async ({ page }) => {
    const { writes } = await routeWeek(page, { healthGranted: true });
    await page.goto('/week');
    await page.getByRole('button', { name: 'Steady' }).click();
    await page.getByRole('button', { name: 'Save reflection' }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
    expect(writes).toEqual(['PATCH', 'POST']);
    await expect(page.getByRole('heading', { name: 'How was your week?' })).toBeVisible();
  });
});
