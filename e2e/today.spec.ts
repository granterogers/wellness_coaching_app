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
  /** The local dates todays_items was asked for, in order. */
  days: string[];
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
    zone = ZONE,
    holdRefetch = false,
  }: {
    items?: ReturnType<typeof item>[];
    ticks?: (route: Route) => Promise<void>;
    zone?: string;
    /** Every todays_items read after the first waits until `release()`. */
    holdRefetch?: boolean;
  } = {},
) {
  const today = isoDay(new Date());
  const seen: Seen = { requests: [], days: [] };
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const status = new Map<string, string | null>();
  let rest = false;
  await blockBackend(page);
  const log = (req: Request) => {
    const url = new URL(req.url());
    seen.requests.push({ method: req.method(), path: url.pathname, body: req.postDataJSON() as unknown });
  };
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, { full_name: 'Ana López', timezone: zone }));
  await page.route(
    `${BACKEND}/rest/v1/programmes*`,
    json(200, [{ starts_on: plusDays(today, -2), ends_on: plusDays(today, 87) }]),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, async (route) => {
    seen.days.push((route.request().postDataJSON() as { local_date: string }).local_date);
    if (holdRefetch && seen.days.length > 1) await held;
    await json(
      200,
      items.map((i) => ({
        ...i,
        status: status.has(i.item_id) ? status.get(i.item_id) : i.status,
        rest_day: rest,
      })),
    )(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, async (route) => {
    log(route.request());
    if (ticks) return ticks(route);
    const body = route.request().postDataJSON() as { item: string; status: string };
    const was = status.has(body.item)
      ? status.get(body.item)
      : items.find((i) => i.item_id === body.item)?.status;
    if (was !== 'done') status.set(body.item, body.status);
    await json(200, {})(route);
  });
  await page.route(`${BACKEND}/rest/v1/completions*`, async (route) => {
    log(route.request());
    const itemId = new URL(route.request().url()).searchParams.get('programme_item_id')?.replace('eq.', '');
    if (route.request().method() === 'GET') return json(200, { id: 7 })(route);
    if (itemId) status.set(itemId, null);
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
  return { seen, today, release };
}

const card = (page: Page, name: RegExp | string) =>
  page.locator('.practice', { hasText: name }).getByRole('button', { name: /^Done: / });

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
    await expect(page.getByText('Day 3 of 90', { exact: true })).toBeAttached();
    await expect(page.getByText('DAY 3 OF 90', { exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: '0 of 2 practices done today' })).toBeVisible();
    await expect(page.locator('.practice', { hasText: 'Box breathing' })).toContainText(
      '5 minutes · Morning',
    );
    await expect(page.locator('.practice', { hasText: 'Sun salutation' })).toContainText(
      '20 minutes · Evening',
    );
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
    await sheet.getByRole('textbox', { name: 'Note for your coach' }).fill('Calmer than yesterday.');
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
    // The clock is fake from the start (the undo offer waits for the sheet to close, then lasts
    // 5 s), so no real timer started before it can fire in the middle of the test. It is paused and
    // stepped by hand: a running fake clock still moves with real time, so on a slow runner the
    // offer could lapse before the tap lands.
    await page.clock.install();
    const { seen } = await routeToday(page);
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await expect(box).toBeVisible();
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await box.click();
    await page.clock.runFor(500); // the sheet rises after 150 ms
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await page.clock.runFor(1000); // the sheet's closing timers
    await expect(sheet).toBeHidden();
    await page.clock.runFor(2500); // 3.5 s into the offer
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.clock.resume();
    await expect(box).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(() => seen.requests.some((r) => r.method === 'DELETE' && r.path === '/rest/v1/completions'))
      .toBe(true);
  });

  test('partly done from the practice’s details, which show its instructions', async ({ page }) => {
    const { seen } = await routeToday(page);
    await page.goto('/today');
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const details = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(details).toContainText('Breathe in for four, hold for four.');
    await details.getByRole('button', { name: 'Mark as partly done' }).click();
    const feel = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(feel).toBeVisible(); // partly done is a tick too
    await feel.press('Escape');
    await expect(page.locator('.practice', { hasText: 'Box breathing' })).toContainText('Partly done');
    await expect
      .poll(() => seen.requests.find((r) => r.path === '/rest/v1/rpc/record_completion')?.body)
      .toMatchObject({ status: 'partial' });
  });

  test('a practice partly done lights half its point on the orbit, and the orbit says so', async ({
    page,
  }) => {
    await routeToday(page);
    await page.goto('/today');
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    await page
      .getByRole('dialog', { name: 'Box breathing' })
      .getByRole('button', { name: 'Mark as partly done' })
      .click();
    const feel = page.getByRole('dialog', { name: 'How do you feel?' });
    // Risen into view, as a person sees it before closing it. It counts as visible from the frame it
    // is added, still below the screen, and until it has registered as the topmost sheet (a few
    // renders later) an Escape goes to the practice's details, still on their way out.
    await expect(feel).toBeInViewport({ ratio: 1 });
    await feel.press('Escape');
    await expect(feel).toBeHidden(); // the page is back in the accessibility tree
    // Not "1 of 2 done": partly done is its own state, in the name and in the shape.
    await expect(
      page.getByRole('img', { name: '0 of 2 practices done today and 1 partly done' }),
    ).toBeVisible();
    await expect(page.getByTestId('orbit-half')).toHaveCount(1);
    await expect(page.locator('.orbit-point[data-done="partial"]')).toHaveCount(1);
    await expect(page.locator('.orbit-point[data-done="true"]')).toHaveCount(0);
    // The card's point is half lit the same way, with no check, and its line says it in words.
    const box = page.locator('.practice', { hasText: 'Box breathing' });
    await expect(box.locator('.practice-point')).toHaveAttribute('data-done', 'partial');
    await expect(box.locator('.practice-check')).toHaveCSS('opacity', '0');
    await expect(box).toContainText('Partly done');
    // Box breathing is the first practice: its half arc ends at its point, at 12 o'clock's turn.
    const fill = page.locator('.orbit-fill[data-done="partial"]');
    const [dash, offset] = await fill.evaluate((el) => [
      Number(el.getAttribute('stroke-dasharray')?.split(' ')[0]),
      Number(el.getAttribute('stroke-dashoffset')),
    ]);
    expect(-offset).toBeCloseTo(dash, 3); // lit from half way along its arc to its end
  });

  test('a sheet opened from the keyboard takes the focus, keeps it, and gives it back', async ({ page }) => {
    await routeToday(page);
    await page.goto('/today');
    const inside = (name: string) =>
      page.evaluate((n) => {
        const dialog = document.activeElement?.closest('[role="dialog"]');
        return !!dialog && dialog.textContent.includes(n);
      }, name);
    // The feeling sheet, from the tick: the sheet itself takes the focus, so no stray Enter picks a feeling.
    const tick = card(page, 'Box breathing');
    await tick.focus();
    await page.keyboard.press('Enter');
    const feel = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(feel).toBeVisible();
    await expect(feel).toBeFocused();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await inside('How do you feel?')).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(feel).toBeHidden();
    await expect(tick).toBeFocused();

    // The practice's details, from its card; a practice already done starts on the sheet, not on
    // "Not done yet".
    const open = page.locator('.practice-open', { hasText: 'Box breathing' });
    await open.focus();
    await page.keyboard.press('Enter');
    const details = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(details).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(details).toBeVisible();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await inside('Box breathing')).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(open).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The Enter on arrival changed nothing: still done, no second sheet came.
    await expect(tick).toHaveAttribute('aria-pressed', 'true');
  });

  test('the feeling sheet closing itself gives the focus back to the tick', async ({ page }) => {
    await routeToday(page);
    await page.goto('/today');
    const tick = card(page, 'Box breathing');
    await tick.focus();
    await page.keyboard.press('Enter');
    const feel = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(feel).toBeFocused();
    await expect(feel).toBeHidden({ timeout: 10_000 });
    await expect(tick).toBeFocused();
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
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(box).toHaveAttribute('aria-pressed', 'true');
    await expect(box).toHaveAccessibleDescription('Saved on this device');
  });

  test('a sent tick stays ticked while the list reloads', async ({ page }) => {
    const { seen, release } = await routeToday(page, { holdRefetch: true });
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await box.click();
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await expect(sheet).toBeVisible();
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();
    // Sent, out of the queue, and the reload is on its way but not back.
    await expect.poll(() => seen.days.length).toBe(2);
    await expect(box).not.toHaveAccessibleDescription('Saved on this device');
    await expect(box).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('img', { name: '1 of 2 practices done today' })).toBeVisible();
    release();
    await expect(box).toHaveAttribute('aria-pressed', 'true');
  });

  test('“not done yet” waits out the undo offer, so undo keeps the feeling logged', async ({ page }) => {
    const { seen } = await routeToday(page);
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await box.click();
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await sheet.getByRole('button', { name: 'Steady' }).click();
    await expect.poll(() => seen.requests.some((r) => r.path === '/rest/v1/feedback')).toBe(true);

    await box.click(); // not done after all…
    await expect(box).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('status').filter({ hasText: 'Marked as not done' })).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click(); // …it was
    await expect(box).toHaveAttribute('aria-pressed', 'true');
    await expect(box).toBeFocused();

    // A later write goes through, and nothing was deleted before it.
    await card(page, 'Sun salutation').click();
    await expect
      .poll(() => seen.requests.filter((r) => r.path === '/rest/v1/rpc/record_completion').length)
      .toBe(2);
    expect(seen.requests.some((r) => r.method === 'DELETE')).toBe(false);
  });

  test('“not done yet” is sent once the undo offer ends', async ({ page }) => {
    // The clock is fake from the start, so no real undo timer is left running.
    await page.clock.install();
    const { seen } = await routeToday(page, {
      items: [item('a', { status: 'partial' }), item('b', { title_en: 'Sun salutation' })],
    });
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await expect(box).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const details = page.getByRole('dialog', { name: 'Box breathing' });
    await details.getByRole('button', { name: 'Not done yet' }).click();
    await expect(details).toBeHidden();
    await page.mouse.move(0, 0); // a pointer resting on the offer holds it open
    await expect(box).toHaveAttribute('aria-pressed', 'false');
    await expect(box).toHaveAccessibleDescription('Saved on this device'); // held, but stored
    await page.clock.runFor(4000);
    expect(seen.requests.some((r) => r.method === 'DELETE')).toBe(false);
    await page.clock.runFor(1100);
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
    await expect
      .poll(() => seen.requests.some((r) => r.method === 'DELETE' && r.path === '/rest/v1/completions'))
      .toBe(true);
    await expect(box).toHaveAttribute('aria-pressed', 'false');
  });

  test('tapping a practice again just after “not done yet” puts it back without deleting it', async ({
    page,
  }) => {
    const { seen } = await routeToday(page, {
      items: [item('a', { status: 'done' }), item('b', { title_en: 'Sun salutation' })],
    });
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await box.click(); // not done…
    await expect(box).toHaveAttribute('aria-pressed', 'false');
    await box.click(); // …it was
    await expect(box).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog', { name: 'How do you feel?' })).toHaveCount(0);
    await card(page, 'Sun salutation').click();
    await expect
      .poll(() => seen.requests.filter((r) => r.path === '/rest/v1/rpc/record_completion').length)
      .toBe(1);
    expect(seen.requests.some((r) => r.method === 'DELETE')).toBe(false);
    expect(seen.requests[0]?.body).toMatchObject({ item: 'b' });
  });

  test('an undo offer held under the pointer keeps “not done yet” unsent', async ({ page }) => {
    await page.clock.install();
    const { seen } = await routeToday(page, { items: [item('a', { status: 'done' })] });
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await box.click();
    const offer = page.getByRole('status').filter({ hasText: 'Marked as not done' });
    await offer.hover();
    // The pause stores the untick held for a minute, renewed every 30 s; each store lands in
    // IndexedDB a moment after the fake clock asks for it. Moving the clock past a hold before its
    // renewal is stored lets the queue judge the old hold against a clock already beyond it, which
    // real time never does. So the clock moves 30 s at a time, each step once the renewal is stored:
    // longer than one stored hold in all, so it is renewed.
    await expect.poll(() => heldFor(page)).toBeGreaterThan(30_000);
    for (let step = 0; step < 3; step++) {
      await page.clock.runFor(30_000);
      await expect.poll(() => heldFor(page)).toBeGreaterThan(30_000);
    }

    expect(seen.requests.some((r) => r.method === 'DELETE')).toBe(false);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await page.mouse.move(0, 0);
    await page.clock.runFor(5100);
    await expect
      .poll(() => seen.requests.some((r) => r.method === 'DELETE' && r.path === '/rest/v1/completions'))
      .toBe(true);
  });

  test('leaving the app ends the undo offer and sends “not done yet”', async ({ page }) => {
    const { seen } = await routeToday(page, { items: [item('a', { status: 'done' })] });
    await page.goto('/today');
    await card(page, 'Box breathing').click();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
    await expect
      .poll(() => seen.requests.some((r) => r.method === 'DELETE' && r.path === '/rest/v1/completions'))
      .toBe(true);
  });

  test('a partly done practice tapped back after “not done yet” becomes done, keeping its feeling', async ({
    page,
  }) => {
    const { seen } = await routeToday(page, { items: [item('a', { status: 'partial' })] });
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await expect(page.locator('.practice', { hasText: 'Box breathing' })).toContainText('Partly done');
    await box.click(); // not done…
    await expect(box).toHaveAttribute('aria-pressed', 'false');
    await box.click(); // …done, in fact
    await expect(box).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.practice', { hasText: 'Box breathing' })).not.toContainText('Partly done');
    await expect
      .poll(() => seen.requests.find((r) => r.path === '/rest/v1/rpc/record_completion')?.body)
      .toMatchObject({ item: 'a', status: 'done' });
    expect(seen.requests.some((r) => r.method === 'DELETE')).toBe(false);
  });

  test('a feeling saved just after midnight goes with the tick it is about', async ({ page }) => {
    const now = new Date();
    let start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 50);
    if (start > now.getTime()) start -= 24 * 3600 * 1000;
    const before = new Date(start).toISOString().slice(0, 10);
    await page.clock.install({ time: start });
    const { seen } = await routeToday(page, { zone: 'UTC' });
    const lookups: string[] = [];
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (req.method() === 'GET' && url.pathname === '/rest/v1/completions')
        lookups.push(url.searchParams.get('scheduled_for') ?? '');
    });
    await page.goto('/today');
    await card(page, 'Box breathing').click();
    await page.clock.runFor(200);
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await sheet.getByRole('button', { name: 'Add a note' }).click();
    await page.clock.runFor(40_000); // midnight passes while the note is open
    await expect(sheet).toBeVisible();
    expect(seen.days).not.toContain(plusDays(before, 1)); // the new day waits for the sheet
    await sheet.getByRole('textbox', { name: 'Note for your coach' }).fill('Late one.');
    await sheet.getByRole('button', { name: 'Steady' }).click();
    await sheet.getByRole('button', { name: 'Save note' }).click();
    await expect.poll(() => lookups).toEqual([`eq.${before}`]);
    await page.mouse.move(0, 0);
    await page.clock.runFor(6000); // the offer ends, then the new day loads
    await expect.poll(() => seen.days.at(-1)).toBe(plusDays(before, 1));
  });

  test('a held “not done yet” survives the app closing, and is sent later', async ({ page }) => {
    const { seen } = await routeToday(page, { items: [item('a', { status: 'done' })] });
    await page.goto('/today');
    const box = card(page, 'Box breathing');
    await box.click();
    await expect(box).toHaveAccessibleDescription('Saved on this device');
    await page.reload();
    await expect(card(page, 'Box breathing')).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(() => seen.requests.some((r) => r.method === 'DELETE' && r.path === '/rest/v1/completions'), {
        timeout: 15_000,
      })
      .toBe(true);
  });

  test('closing the feeling sheet keeps a picked feeling and its note', async ({ page }) => {
    const { seen } = await routeToday(page);
    await page.goto('/today');
    await card(page, 'Box breathing').click();
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await sheet.getByRole('button', { name: 'Add a note' }).click();
    const note = sheet.getByRole('textbox', { name: 'Note for your coach' });
    await expect(note).toBeFocused();
    await note.fill('Slept badly.');
    await sheet.getByRole('button', { name: 'Flat' }).click();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect
      .poll(() => seen.requests.filter((r) => r.path === '/rest/v1/feedback').map((r) => r.body))
      .toEqual([expect.objectContaining({ mood: 2, note: 'Slept badly.' })]);
  });

  test('a tap just after midnight logs nothing to the day that has gone', async ({ page }) => {
    const now = new Date();
    let start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 50);
    if (start > now.getTime()) start -= 24 * 3600 * 1000;
    const before = new Date(start).toISOString().slice(0, 10);
    await page.clock.install({ time: start });
    const { seen } = await routeToday(page, { zone: 'UTC' });
    await page.goto('/today');
    await expect(card(page, 'Box breathing')).toBeVisible();
    await page.clock.runFor(15_000); // past midnight, before the screen's own check
    await card(page, 'Box breathing').click();
    await expect.poll(() => seen.days.at(-1)).toBe(plusDays(before, 1));
    expect(seen.requests.some((r) => r.path === '/rest/v1/rpc/record_completion')).toBe(false);
  });

  test('after midnight it loads the new day instead of logging to the old one', async ({ page }) => {
    // Half a minute before midnight UTC, at most a day ago (the test session stays valid).
    const now = new Date();
    let start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 30);
    if (start > now.getTime()) start -= 24 * 3600 * 1000;
    const before = new Date(start).toISOString().slice(0, 10);
    await page.clock.install({ time: start });
    const { seen } = await routeToday(page, { zone: 'UTC' });
    await page.goto('/today');
    await expect(card(page, 'Box breathing')).toBeVisible();
    expect(seen.days).toEqual([before]);
    await page.clock.runFor(61_000);
    await expect.poll(() => seen.days.at(-1)).toBe(plusDays(before, 1));
    await expect(card(page, 'Box breathing')).toBeVisible();
  });

  test('nothing due reads calmly', async ({ page }) => {
    await routeToday(page, { items: [] });
    await page.goto('/today');
    await expect(page.getByText('No practices today. Rest is practice too.')).toBeVisible();
  });
});

/** How long from now the stored untick is held, in ms (0 if nothing is held). */
async function heldFor(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('keyval-store');
        open.onupgradeneeded = () => open.result.createObjectStore('keyval');
        open.onerror = () => {
          reject(open.error ?? new Error('open failed'));
        };
        open.onsuccess = () => {
          const db = open.result;
          let all: IDBRequest<unknown[]>;
          try {
            all = db.transaction('keyval', 'readonly').objectStore('keyval').getAll();
          } catch (error) {
            db.close();
            reject(error instanceof Error ? error : new Error('read failed'));
            return;
          }
          all.onsuccess = () => {
            db.close();
            const until = (all.result as ({ writes?: { holdUntil?: string }[] } | undefined)[])
              .flatMap((stored) => stored?.writes ?? [])
              .map((w) => (w.holdUntil ? Date.parse(w.holdUntil) - Date.now() : 0));
            resolve(Math.max(0, ...until));
          };
          all.onerror = () => {
            db.close();
            reject(all.error ?? new Error('read failed'));
          };
        };
      }),
  );
}
