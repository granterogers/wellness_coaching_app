import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BACKEND, blockBackend, signIn } from './session';

// Week (brief §8) against routed Supabase answers: the seven rings, the day-by-day grid, the
// consistency words, "welcome back" after a gap, and the reflection from Friday. Every call is
// routed; anything else is refused.

test.use({ serviceWorkers: 'block' });

const DAY_MS = 24 * 3600 * 1000;

/** 10:00 UTC on the latest given ISO weekday (1 = Monday) that has already passed. */
function lastWeekday(isoDay: number): Date {
  const now = Date.now();
  const d = new Date(now);
  d.setUTCHours(10, 0, 0, 0);
  const iso = ((d.getUTCDay() + 6) % 7) + 1;
  let t = d.getTime() - ((iso - isoDay + 7) % 7) * DAY_MS;
  if (t > now) t -= 7 * DAY_MS;
  return new Date(t);
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (day: string, n: number) => isoDate(new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY_MS));

/** One due item of the week, as week_items returns it. */
const row = (day: string, item: string, practice: string, over: Record<string, unknown> = {}) => ({
  day,
  item_id: item,
  practice_id: practice,
  type: practice === 'breath' ? 'breathwork' : 'yoga',
  title_en: practice === 'breath' ? 'Box breathing' : 'Sun salutation',
  title_es: practice === 'breath' ? 'Respiración cuadrada' : 'Saludo al sol',
  time_of_day: 'morning',
  sort_order: practice === 'breath' ? 1 : 2,
  status: null,
  rest_day: false,
  ...over,
});

/**
 * A week seen on its Friday: breathing every day (Mon and Tue done, Wed a rest day, Thu partly
 * done, Fri not yet), a sun salutation on Tue (done), Thu and Sat. So far: 4 of 6 done.
 */
function sampleWeek(monday: string) {
  const d = (n: number) => plusDays(monday, n);
  const breath = [
    row(d(0), 'a', 'breath', { status: 'done' }),
    row(d(1), 'a', 'breath', { status: 'done' }),
    row(d(2), 'a', 'breath', { rest_day: true }),
    row(d(3), 'a', 'breath', { status: 'partial' }),
    row(d(4), 'a', 'breath'),
    row(d(5), 'a', 'breath'),
    row(d(6), 'a', 'breath'),
  ];
  const sun = [row(d(1), 'b', 'sun', { status: 'done' }), row(d(3), 'b', 'sun'), row(d(5), 'b', 'sun')];
  return [...breath, ...sun].sort((x, y) => x.day.localeCompare(y.day));
}

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface Writes {
  reflections: { method: string; query: string; body: unknown }[];
}

/** Routes what Week reads and writes. The clock must already be installed at `now`. */
async function routeWeek(
  page: Page,
  now: Date,
  {
    items,
    lastPractised,
    reflection = null,
    failItems = false,
    offline,
    restDays = [],
    zone = 'Europe/London',
    missed = 0,
  }: {
    items?: ReturnType<typeof row>[];
    lastPractised?: string | null;
    reflection?: { mood: number | null; text: string | null } | null;
    failItems?: boolean;
    /** While `offline.now` is true, reflection writes fail as if the connection had dropped. */
    offline?: { now: boolean };
    /** Rest days read straight from rest_days (also days with nothing due). */
    restDays?: string[];
    /** The client's time zone (`now` is read as a date in UTC: pick zones that agree). */
    zone?: string;
    /** Practice days consistency finds between the last practice and today. */
    missed?: number;
  } = {},
) {
  const today = isoDate(now);
  const iso = ((now.getUTCDay() + 6) % 7) + 1;
  const monday = plusDays(today, 1 - iso);
  const writes: Writes = { reflections: [] };
  const asked: Record<string, unknown>[] = [];
  let stored = reflection;
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, { full_name: 'Ana López', timezone: zone }));
  await page.route(`${BACKEND}/rest/v1/rpc/week_items`, async (route) => {
    asked.push(route.request().postDataJSON() as Record<string, unknown>);
    if (failItems) return json(500, { code: 'XX000', message: 'boom' })(route);
    await json(200, items ?? sampleWeek(monday))(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/consistency`, async (route) => {
    const { from_date, to_date } = route.request().postDataJSON() as { from_date: string; to_date: string };
    // The days since the last practice end yesterday; the last seven days: 5 of 6; this month so
    // far: 9 of 11 (81%, never rounded up).
    const answer =
      to_date !== today
        ? { practised_days: 0, scheduled_days: missed }
        : from_date === plusDays(today, -6)
          ? { practised_days: 5, scheduled_days: 6 }
          : { practised_days: 9, scheduled_days: 11 };
    await json(200, [answer])(route);
  });
  await page.route(`${BACKEND}/rest/v1/completions*`, async (route) => {
    const last = lastPractised === undefined ? plusDays(today, -1) : lastPractised;
    await json(200, last ? [{ scheduled_for: last }] : [])(route);
  });
  await page.route(
    `${BACKEND}/rest/v1/rest_days*`,
    json(
      200,
      restDays.map((local_date) => ({ local_date })),
    ),
  );
  await page.route(`${BACKEND}/rest/v1/reflections*`, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(200, stored ? [stored] : [])(route);
    if (offline?.now) return route.abort('internetdisconnected');
    const body = req.postDataJSON() as { mood: number | null; text: string | null };
    writes.reflections.push({ method: req.method(), query: new URL(req.url()).search, body });
    if (req.method() === 'PATCH') {
      if (!stored) return json(200, [])(route);
      stored = { mood: body.mood, text: body.text };
      return json(200, [{ id: 1 }])(route);
    }
    stored = { mood: body.mood, text: body.text };
    await route.fulfill({ status: 201 });
  });
  return {
    today,
    monday,
    writes,
    asked,
    /** Changes what the server holds for this week's reflection (another device wrote it). */
    setReflection: (next: { mood: number | null; text: string | null } | null) => {
      stored = next;
    },
  };
}

const mark = (page: Page, practice: string, day: number) =>
  page
    .getByRole('row', { name: new RegExp(`^${practice}`) })
    .getByRole('cell')
    .nth(day)
    .locator('.week-mark');

test.describe('Week @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('shows the week as rings and a day-by-day grid, with the consistency words', async ({ page }) => {
    // On the 7th the last seven days are the month so far: pick a Friday where they differ.
    let friday = lastWeekday(5);
    if (friday.getUTCDate() === 7) friday = new Date(friday.getTime() - 7 * DAY_MS);
    await page.clock.install({ time: friday });
    const { monday, asked } = await routeWeek(page, friday);
    await page.goto('/week');

    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'This week: 3 of 6 practices done and 1 partly done' }),
    ).toBeVisible();
    expect(asked[0]).toMatchObject({ from_date: monday, to_date: plusDays(monday, 6) });
    await expect(page.getByText('5 of 6 practice days in the last week')).toBeVisible();
    await expect(page.getByText('81% this month')).toBeVisible();

    const grid = page.getByRole('table', { name: 'Your practices this week, day by day' });
    await expect(grid.getByRole('columnheader')).toHaveCount(7);
    await expect(grid.getByRole('columnheader').first()).toHaveAccessibleName('Monday');
    const breath = ['done', 'done', 'rest', 'partial', 'open', 'ahead', 'ahead'];
    for (const [d, cell] of breath.entries())
      await expect(mark(page, 'Box breathing', d)).toHaveAttribute('data-cell', cell);
    await expect(mark(page, 'Box breathing', 3)).toHaveText('Partly done');
    await expect(mark(page, 'Box breathing', 2)).toHaveText('Rest day');
    await expect(mark(page, 'Sun salutation', 1)).toHaveAttribute('data-cell', 'done');
    await expect(mark(page, 'Sun salutation', 3)).toHaveAttribute('data-cell', 'open');
    await expect(mark(page, 'Sun salutation', 0)).toHaveCount(0);
    // Not ticked is a hollow ring, never red; no streaks, no welcome back after yesterday's practice.
    await expect(page.getByText(/Welcome back/)).toHaveCount(0);

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations).toEqual([]);
  });

  test('welcomes the client back after a few days away, and points to Today', async ({ page }) => {
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    const monday = plusDays(isoDate(friday), -4);
    // Practised on Monday, then three practice days missed; today's breathing is due.
    await routeWeek(page, friday, {
      lastPractised: monday,
      missed: 3,
      items: [0, 1, 2, 3, 4].map((d) =>
        row(plusDays(monday, d), 'a', 'breath', d === 0 ? { status: 'done' } : {}),
      ),
    });
    await page.goto('/week');
    await expect(page.getByText('Welcome back. Today’s practice is ready.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Go to Today' })).toHaveAttribute('href', '/today');
  });

  test('keeping to a sparse schedule is not a gap: no welcome back', async ({ page }) => {
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    const monday = plusDays(isoDate(friday), -4);
    // Mondays, Wednesdays and Fridays: Monday done, Wednesday missed, Friday due today.
    await routeWeek(page, friday, {
      lastPractised: monday,
      missed: 1,
      items: [0, 2, 4].map((d) => row(plusDays(monday, d), 'a', 'breath', d === 0 ? { status: 'done' } : {})),
    });
    await page.goto('/week');
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByText(/Welcome back/)).toHaveCount(0);
  });

  test('a new client with nothing practised yet sees no welcome back', async ({ page }) => {
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    await routeWeek(page, friday, { lastPractised: null, items: [] });
    await page.goto('/week');
    await expect(page.getByText('Your week will fill in as you practise.')).toBeVisible();
    await expect(page.getByText(/Welcome back/)).toHaveCount(0);
  });

  test('from Friday the client can write a reflection, saved once for the week', async ({ page }) => {
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    const { monday, writes } = await routeWeek(page, friday);
    await page.goto('/week');

    const form = page.getByRole('region', { name: 'How was your week?' });
    await expect(form).toBeVisible();
    const save = form.getByRole('button', { name: 'Save reflection' });
    await expect(save).toBeDisabled();
    await form.getByRole('button', { name: 'Light' }).click();
    await form.getByLabel('Your reflection').fill('  Calmer mornings.  ');
    await save.click();

    await expect(form.getByRole('status')).toHaveText('Saved');
    await expect.poll(() => writes.reflections.map((w) => w.method)).toEqual(['PATCH', 'POST']);
    expect(writes.reflections[0]?.query).toContain(`week_start=eq.${monday}`);
    expect(writes.reflections[1]?.body).toMatchObject({
      week_start: monday,
      mood: 4,
      text: 'Calmer mornings.',
    });
    await expect(form.getByRole('button', { name: 'Update reflection' })).toBeDisabled();
  });

  test('an earlier reflection fills the form and an update changes it in place', async ({ page }) => {
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    const { writes } = await routeWeek(page, friday, { reflection: { mood: null, text: 'Busy week' } });
    await page.goto('/week');

    const form = page.getByRole('region', { name: 'How was your week?' });
    const text = form.getByLabel('Your reflection');
    await expect(text).toHaveValue('Busy week');
    const update = form.getByRole('button', { name: 'Update reflection' });
    await expect(update).toBeDisabled();
    await text.fill('Busy, but I kept my mornings.');
    await update.click();
    await expect(form.getByRole('status')).toHaveText('Saved');
    await expect.poll(() => writes.reflections.map((w) => w.method)).toEqual(['PATCH']);
    expect(writes.reflections[0]?.body).toEqual({ mood: null, text: 'Busy, but I kept my mornings.' });
  });

  test('a rest day with nothing due still shows as rest', async ({ page }) => {
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    const today = isoDate(friday);
    // Only Saturday has a practice; Thursday is a rest day with nothing due.
    await routeWeek(page, friday, {
      items: [row(plusDays(today, 1), 'a', 'breath')],
      restDays: [plusDays(today, -1)],
    });
    await page.goto('/week');
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByTestId('orbit-rest')).toHaveCount(1);
  });

  test('a reflection written on another device fills the form when the week reloads', async ({ page }) => {
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    const { setReflection } = await routeWeek(page, friday);
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    await expect(form.getByRole('button', { name: 'Save reflection' })).toBeVisible();
    // The week is kept on this device; meanwhile the phone saved a reflection.
    setReflection({ mood: 3, text: 'Written on my phone' });
    await page.clock.runFor(60_000); // the kept copy is now old enough to check again on opening
    await page.reload();
    await expect(form.getByLabel('Your reflection')).toHaveValue('Written on my phone');
    await expect(form.getByRole('button', { name: 'Steady' })).toHaveAttribute('aria-pressed', 'true');
    await expect(form.getByRole('button', { name: 'Update reflection' })).toBeDisabled();
  });

  test('a reflection being written on Sunday night keeps its week past midnight', async ({ page }) => {
    // 23:59:30 UTC on the latest Sunday that has passed, read in UTC.
    let start = lastWeekday(7).getTime() + (13 * 3600 + 59 * 60 + 30) * 1000;
    if (start > Date.now()) start -= 7 * DAY_MS;
    const sunday = new Date(start);
    await page.clock.install({ time: sunday });
    const { monday, asked, writes } = await routeWeek(page, sunday, { zone: 'UTC' });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    await form.getByLabel('Your reflection').fill('A good end to the week.');
    await page.clock.runFor(60_000); // past midnight, and past the screen's clock tick
    await expect(form.getByLabel('Your reflection')).toHaveValue('A good end to the week.');
    expect(asked.map((a) => a.from_date)).toEqual([monday]);
    // Coming back to the app reloads in the background: the new week loads, the draft stays.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    await expect.poll(() => asked.map((a) => a.from_date)).toContain(plusDays(monday, 7));
    await expect(form.getByLabel('Your reflection')).toHaveValue('A good end to the week.');

    await form.getByRole('button', { name: 'Save reflection' }).click();
    await expect.poll(() => writes.reflections.at(-1)?.body).toMatchObject({ week_start: monday });
    // Saved: now the new week shows, and Monday has no reflection to write.
    await expect(form).toHaveCount(0);
  });

  test('before Friday there is no reflection to write', async ({ page }) => {
    const wednesday = lastWeekday(3);
    await page.clock.install({ time: wednesday });
    await routeWeek(page, wednesday);
    await page.goto('/week');
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByRole('region', { name: 'How was your week?' })).toHaveCount(0);
  });

  test('a failed load keeps the title and offers a calm retry', async ({ page }) => {
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    await routeWeek(page, friday, { failItems: true });
    await page.goto('/week');
    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    await expect(page.getByRole('button', { name: /try again/i })).toBeVisible();
  });
});

test.describe('Week offline', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('a reflection written offline is kept on the device and sent when back online', async ({ page }) => {
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    const offline = { now: false };
    const { writes } = await routeWeek(page, friday, { offline });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    await expect(form).toBeVisible();

    offline.now = true;
    await form.getByLabel('Your reflection').fill('Written on the train.');
    await form.getByRole('button', { name: 'Save reflection' }).click();
    await expect(form.getByRole('status')).toHaveText('Saved on this device');
    expect(writes.reflections).toEqual([]);

    offline.now = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => writes.reflections.map((w) => w.method)).toEqual(['PATCH', 'POST']);
    await expect(form.getByRole('status')).toHaveText('Saved');
  });
});

test.describe('Week never loaded on this device', () => {
  test('offline, it says the week will show once back online, then shows it', async ({ page, context }) => {
    await signIn(page);
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    await routeWeek(page, friday);
    // The first read goes out as the connection drops; nothing gets through until it's back, then
    // reads reach the routed server above.
    const net = { offline: false, dropped: false };
    await page.route(`${BACKEND}/rest/v1/rpc/week_items`, async (route) => {
      if (!net.dropped) {
        net.dropped = true;
        net.offline = true;
        await context.setOffline(true);
      }
      if (net.offline) return route.abort('internetdisconnected');
      return route.fallback();
    });
    await page.goto('/week');
    await expect(page.getByText('Your week will show here when you’re back online.')).toBeVisible();
    await expect(page.getByText('You’re offline')).toBeVisible();
    await expect(page.locator('.skeleton')).toHaveCount(0);

    net.offline = false;
    await context.setOffline(false);
    await expect(
      page.getByRole('img', { name: 'This week: 3 of 6 practices done and 1 partly done' }),
    ).toBeVisible();
  });

  test('while it loads, its placeholder says it is the week loading', async ({ page }) => {
    await signIn(page);
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    await routeWeek(page, friday);
    // Held, so the placeholder stays up long enough to read.
    await page.route(`${BACKEND}/rest/v1/rpc/week_items`, () => undefined);
    await page.goto('/week');
    await expect(page.locator('.skeleton[role="status"]')).toHaveText('Loading your week');
  });
});

test.describe('Week in Spanish on the narrowest phone', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test('the feelings read without regard to gender, and each fits its button', async ({ page }) => {
    await signIn(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    const friday = lastWeekday(5);
    await page.clock.install({ time: friday });
    await routeWeek(page, friday);
    await page.goto('/week');
    const moods = page.locator('.moods .mood');
    await expect(moods).toHaveText(['Con pesadez', 'Sin chispa', 'Estable', 'Con soltura', 'Radiante']);
    const spilled = await moods.evaluateAll((buttons) =>
      buttons
        .filter((b) => {
          const box = b.getBoundingClientRect();
          const row = (b.parentElement ?? document.body).getBoundingClientRect();
          return b.scrollWidth > b.clientWidth || box.right > row.right + 0.5;
        })
        .map((b) => b.textContent),
    );
    expect(spilled).toEqual([]);
    // Five equal columns, each a full tap wide.
    const widths = await moods.evaluateAll((buttons) =>
      buttons.map((b) => Math.round(b.getBoundingClientRect().width)),
    );
    expect(new Set(widths).size).toBe(1);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(44);
    // Glyphs level along the row, whichever labels take two lines.
    const glyphTops = await moods.evaluateAll((buttons) =>
      buttons.map((b) => Math.round((b.querySelector('svg') ?? b).getBoundingClientRect().top)),
    );
    expect(new Set(glyphTops).size).toBe(1);
  });
});
