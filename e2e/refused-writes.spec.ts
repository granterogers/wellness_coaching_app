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

/** The client's health-data consent, as current_consents returns it (`undefined`: none answered). */
const consents = (granted?: boolean) =>
  granted === undefined
    ? []
    : [
        {
          kind: 'health_data',
          granted,
          policy_version: '2026-12',
          granted_at: '2026-12-01T10:00:00Z',
          withdrawn_at: granted ? null : '2026-12-02T10:00:00Z',
        },
      ];

/** Routes what Today reads; ticks and rest days answer as given (refusals: nothing is stored). */
async function routeToday(
  page: Page,
  {
    items = [practice],
    ticks,
    rests,
    healthGranted,
  }: {
    items?: Record<string, unknown>[];
    ticks?: (route: Route) => Promise<void>;
    rests?: (route: Route) => Promise<void>;
    healthGranted?: boolean;
  },
) {
  const today = isoDay(new Date());
  const sent = { ticks: 0, rests: 0, unticks: 0 };
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, { full_name: 'Ana López', timezone: ZONE }));
  await page.route(
    `${BACKEND}/rest/v1/programmes*`,
    json(200, [{ starts_on: plusDays(today, -2), ends_on: plusDays(today, 87) }]),
  );
  // Ticks the default answer stored, so the list read again after a tick shows them.
  const stored = new Map<unknown, string>();
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, (route) =>
    json(
      200,
      items.map((i) => (stored.has(i.item_id) ? { ...i, status: stored.get(i.item_id) } : i)),
    )(route),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, async (route) => {
    sent.ticks++;
    if (ticks) return ticks(route);
    const body = route.request().postDataJSON() as { item: string; status: string };
    stored.set(body.item, body.status);
    await json(200, {})(route);
  });
  await page.route(`${BACKEND}/rest/v1/completions*`, async (route) => {
    if (route.request().method() === 'DELETE') sent.unticks++;
    await route.fulfill({ status: 204 });
  });
  await page.route(`${BACKEND}/rest/v1/rest_days*`, async (route) => {
    sent.rests++;
    await (rests ?? ((r: Route) => r.fulfill({ status: 201 })))(route);
  });
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json(200, { reminders_enabled: true, theme: 'system' }),
  );
  let given = consents(healthGranted);
  await page.route(`${BACKEND}/rest/v1/current_consents*`, (route) => json(200, given)(route));
  // Giving consent in Me.
  await page.route(`${BACKEND}/rest/v1/consents*`, async (route) => {
    const body = route.request().postDataJSON() as { kind: string; granted: boolean };
    if (body.kind === 'health_data') given = consents(body.granted);
    await route.fulfill({ status: 201 });
  });
  await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, json(200, null));
  return { today, sent };
}

const card = (page: Page, name: RegExp | string) =>
  page.getByRole('button', { name, exact: false }).filter({ has: page.locator('.practice-title') });

const CLOSED_EN = 'You can’t add anything new right now.';
const PAUSED_EN = 'Ticks are paused while health-data sharing is off. You can share it again in Me.';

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

  test('a tick refused after the health-data consent was withdrawn elsewhere says so, and nothing new is offered', async ({
    page,
  }) => {
    // This device still thinks the consent is given; the server's RLS says no (42501).
    const { sent } = await routeToday(page, { ticks: RLS('completions'), healthGranted: true });
    await page.goto('/today');
    await card(page, /Box breathing/).click();

    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'You can’t add anything new right now, so this wasn’t saved.' }),
    ).toBeVisible();
    await expect(page.getByRole('img', { name: '0 of 1 practice done today' })).toBeVisible();
    // The feeling sheet doesn't stay up for a tick that didn't land.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Logging is closed now: the card can't be ticked (it keeps focus and says why) and there's no
    // rest day to take.
    const box = card(page, /Box breathing/);
    await expect(box).toHaveAttribute('aria-disabled', 'true');
    await expect(box).toHaveAccessibleDescription(CLOSED_EN);
    await expect(page.getByText(CLOSED_EN)).toBeVisible();
    // Still focusable (in the tab order), and a tap does nothing.
    await box.focus();
    await expect(box).toBeFocused();
    await box.click({ force: true });
    await expect(page.getByRole('img', { name: '0 of 1 practice done today' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Take a rest day' })).toHaveCount(0);
    expect(sent.ticks).toBe(1);
  });

  test('a tick on a practice no longer in the programme says so', async ({ page }) => {
    const today = isoDay(new Date());
    await routeToday(page, { ticks: NOT_IN_PROGRAMME(today) });
    await page.goto('/today');
    await card(page, /Box breathing/).click();

    await expect(
      page.getByRole('status').filter({
        hasText: 'This practice isn’t in your programme any more, so it wasn’t saved.',
      }),
    ).toBeVisible();
    await expect(page.getByRole('img', { name: '0 of 1 practice done today' })).toBeVisible();
    // Not a closed log: the practice can still be ticked.
    await expect(card(page, /Box breathing/)).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('a refusal never cuts short the undo of a held "not done yet"; it waits for the offer to end', async ({
    page,
  }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let refused = false;
    const today = isoDay(new Date());
    const { sent } = await routeToday(page, {
      items: [
        { ...practice, status: 'done' },
        {
          ...practice,
          item_id: 'b',
          practice_id: 'pr-b',
          title_en: 'Sun salutation',
          type: 'yoga',
          sort_order: 2,
        },
      ],
      ticks: async (route) => {
        await held;
        await NOT_IN_PROGRAMME(today)(route);
        refused = true;
      },
    });
    await page.goto('/today');
    // Sun salutation's tick is on its way (and will be refused); its feeling sheet is closed.
    await card(page, /Sun salutation/).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Box breathing is taken back: held on this device while its Undo shows.
    await card(page, /Box breathing/).click();
    const notDone = page.getByRole('status').filter({ hasText: 'Marked as not done' });
    await expect(notDone).toBeVisible();

    release();
    await expect.poll(() => refused).toBe(true);
    // The undo offer stays, and the held untick wasn't sent.
    await expect(notDone.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(sent.unticks).toBe(0);

    await notDone.getByRole('button', { name: 'Undo' }).click();
    await expect(
      page.getByRole('status').filter({
        hasText: 'This practice isn’t in your programme any more, so it wasn’t saved.',
      }),
    ).toBeVisible();
    await expect(page.getByRole('img', { name: '1 of 2 practices done today' })).toBeVisible();
    expect(sent.unticks).toBe(0);
  });

  test('a waiting reason shows once the unrelated offer runs out on its own', async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let refused = false;
    const today = isoDay(new Date());
    const { sent } = await routeToday(page, {
      items: [
        { ...practice, status: 'done' },
        {
          ...practice,
          item_id: 'b',
          practice_id: 'pr-b',
          title_en: 'Sun salutation',
          type: 'yoga',
          sort_order: 2,
        },
      ],
      ticks: async (route) => {
        await held;
        await NOT_IN_PROGRAMME(today)(route);
        refused = true;
      },
    });
    await page.goto('/today');
    await card(page, /Sun salutation/).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await card(page, /Box breathing/).click();
    const notDone = page.getByRole('status').filter({ hasText: 'Marked as not done' });
    await expect(notDone).toBeVisible();
    release();
    await expect.poll(() => refused).toBe(true);

    // The offer ends by itself (5 s): the held untick goes, then the reason shows.
    const reason = page.getByRole('status').filter({
      hasText: 'This practice isn’t in your programme any more, so it wasn’t saved.',
    });
    await expect(reason).toBeVisible({ timeout: 10_000 });
    await expect(notDone).toHaveCount(0);
    await expect.poll(() => sent.unticks).toBe(1);
  });

  test('while the health-data consent is withdrawn, nothing new is offered, in the list or the details', async ({
    page,
  }) => {
    const { sent } = await routeToday(page, { healthGranted: false });
    await page.goto('/today');
    await expect(page.getByText(PAUSED_EN)).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'Me' })).toHaveAttribute('href', '/me');
    const box = card(page, /Box breathing/);
    await expect(box).toHaveAttribute('aria-disabled', 'true');
    await expect(box).toHaveAccessibleDescription(PAUSED_EN);
    await expect(page.getByRole('button', { name: 'Take a rest day' })).toHaveCount(0);

    // The details still show how to do it, with the same line in place of the ways to log it.
    await page.getByRole('button', { name: 'About Box breathing' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Breathe in for four, hold for four.')).toBeVisible();
    await expect(sheet.getByText(PAUSED_EN)).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Mark as done' })).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Mark as partly done' })).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Close' }).click();
    expect(sent.ticks + sent.rests).toBe(0);
  });

  test('giving the health-data consent again in Me opens ticks again', async ({ page }) => {
    const { sent } = await routeToday(page, { healthGranted: false });
    await page.goto('/today');
    await page.getByRole('main').getByRole('link', { name: 'Me' }).click();
    const health = page.getByRole('listitem', { name: 'Your practice and how it felt' });
    await health.getByRole('button', { name: 'Give consent' }).click();
    await expect(health).toContainText('Given on');

    await page.getByRole('navigation').getByRole('link', { name: 'Today' }).click();
    const box = card(page, /Box breathing/);
    await expect(box).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByText(PAUSED_EN)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Take a rest day' })).toBeVisible();
    await box.click();
    // The feeling sheet rises 150 ms after the tick and, being modal, hides the orbit: close it first.
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('img', { name: '1 of 1 practice done today' })).toBeVisible();
    await expect.poll(() => sent.ticks).toBe(1);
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

    test('while the health-data consent is withdrawn, says ticks are paused and where to share again', async ({
      page,
    }) => {
      await routeToday(page, { healthGranted: false });
      await page.goto('/today');
      await expect(
        page.getByText(
          'Las marcas están en pausa mientras no compartes tus datos de salud. Puedes volver a compartirlos en Yo.',
        ),
      ).toBeVisible();
      await expect(page.getByRole('main').getByRole('link', { name: 'Yo' })).toHaveAttribute('href', '/me');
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
  {
    reflections,
    healthGranted,
    saved = null,
  }: {
    reflections?: (route: Route) => Promise<void>;
    healthGranted?: boolean;
    /** This week's reflection the server already holds. */
    saved?: { mood: number | null; text: string | null } | null;
  },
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
  await page.route(`${BACKEND}/rest/v1/current_consents*`, json(200, consents(healthGranted)));
  let stored: unknown = saved;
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

  test('a reflection refused once logging has closed says so, keeps what was written, and the form goes', async ({
    page,
  }) => {
    const { writes } = await routeWeek(page, { reflections: RLS('reflections'), healthGranted: true });
    await page.goto('/week');
    await page.getByRole('button', { name: 'Steady' }).click();
    await page.getByLabel('Your reflection').fill('A calm week.\nSlept well.');
    await page.getByRole('button', { name: 'Save reflection' }).press('Enter');

    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'You can’t add anything new right now, so this wasn’t saved.' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save reflection' })).toHaveCount(0);
    await expect(page.getByLabel('Your reflection')).toHaveCount(0);
    expect(writes).toEqual(['PATCH', 'POST']);
    // What was written stays to read and copy, with one quiet line on why.
    const kept = page.getByRole('region', { name: 'How was your week?' });
    await expect(kept.getByText('A calm week.')).toBeVisible();
    await expect(kept.getByText('How the week felt: Steady')).toBeVisible();
    await expect(kept.getByText('You can’t add a reflection right now.')).toBeVisible();
    // Focus was on the form's button: it moves to the heading rather than being lost.
    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeFocused();
  });

  test('while the health-data consent is withdrawn, the reflection is paused and says where to change it', async ({
    page,
  }) => {
    const { writes } = await routeWeek(page, { healthGranted: false });
    await page.goto('/week');
    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    await expect(
      page.getByText(
        'Reflections are paused while health-data sharing is off. You can share it again in Me.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'Me' })).toHaveAttribute('href', '/me');
    await expect(page.getByRole('button', { name: 'Save reflection' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'How was your week?' })).toHaveCount(0);
    expect(writes).toEqual([]);
  });

  test("while the consent is withdrawn, this week's saved reflection stays to read", async ({ page }) => {
    await routeWeek(page, { healthGranted: false, saved: { mood: 4, text: 'A good week.' } });
    await page.goto('/week');
    const shown = page.getByRole('region', { name: 'How was your week?' });
    await expect(shown.getByText('A good week.')).toBeVisible();
    await expect(shown.getByText('How the week felt: Light')).toBeVisible();
    await expect(shown.getByRole('textbox')).toHaveCount(0);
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

  test.describe('in Spanish', () => {
    test.use({ locale: 'es-ES' });

    test('while the health-data consent is withdrawn, the reflection is paused', async ({ page }) => {
      await routeWeek(page, { healthGranted: false });
      await page.goto('/week');
      await expect(
        page.getByText(
          'Las reflexiones están en pausa mientras no compartes tus datos de salud. Puedes volver a compartirlos en Yo.',
        ),
      ).toBeVisible();
      await expect(page.getByRole('main').getByRole('link', { name: 'Yo' })).toHaveAttribute('href', '/me');
    });
  });
});
