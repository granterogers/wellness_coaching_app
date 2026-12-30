import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BACKEND, blockBackend, signIn } from './session';

// The client's Progress tab (DECISIONS 2026-12-30), against routed Supabase answers: level, points
// and streak; twelve weeks in the orbit's language; feelings over time; past reflections; the month
// just ended at the top from the 1st to the 7th, and past months after. The client's clock is set,
// always before the real one, so the signed-in session stays valid.

test.use({ serviceWorkers: 'block' });

const plusDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface Options {
  /** The client's day (Europe/London, winter: UTC). */
  today: string;
  startedOn?: string | null;
  language?: 'en' | 'es';
  feelings?: { day: string; mood: number }[];
  reflections?: { week_start: string; mood: number | null; text: string | null }[];
  historyFails?: boolean;
  settings?: { streak_mode: string; weekly_target: number; pause_days: number };
  /** Days with both practices asked and neither done. */
  missed?: string[];
}

/**
 * The history: every day from the start has two practices; most are done, every seventh day is a
 * rest day, and every fifth partly done. Nothing done yet today.
 */
function rows(from: string, to: string, startedOn: string, today: string, missed: string[] = []) {
  const out = [];
  for (let d = from; d <= to; d = plusDays(d, 1)) {
    const i = Math.round((Date.parse(d) - Date.parse(startedOn)) / 86_400_000);
    const rest = i % 7 === 6;
    out.push({
      day: d,
      due: rest ? 0 : 2,
      done: d >= today || rest || missed.includes(d) ? 0 : i % 5 === 4 ? 1 : 2,
      partial: 0,
      feelings: 0,
      notes: 0,
      rest,
    });
  }
  return out;
}

async function routeAll(page: Page, o: Options) {
  const startedOn = o.startedOn === undefined ? '2026-10-01' : o.startedOn;
  await page.clock.install({ time: new Date(`${o.today}T10:00:00Z`) });
  await blockBackend(page);
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith(`${BACKEND}/rest/v1/feedback`)) asked.push('feedback');
  });
  await page.route(`${BACKEND}/rest/v1/profiles*`, (route) =>
    json(200, {
      full_name: 'Ana López',
      locale: o.language ?? 'en',
      timezone: 'Europe/London',
      reminder_time: null,
    })(route),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/programmes*`, json(200, []));
  await page.route(
    `${BACKEND}/rest/v1/coach_clients*`,
    json(200, startedOn === null ? null : { started_on: startedOn }),
  );
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json(200, {
      reminders_enabled: true,
      theme: 'system',
      ...(o.settings ?? { streak_mode: 'weekly', weekly_target: 5, pause_days: 2 }),
    }),
  );
  await page.route(`${BACKEND}/rest/v1/current_consents*`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, json(200, null));
  await page.route(`${BACKEND}/rest/v1/reflections*`, json(200, o.reflections ?? []));
  await page.route(`${BACKEND}/rest/v1/rpc/progress_days`, async (route) => {
    const body = route.request().postDataJSON() as { from_date: string; to_date: string };
    await json(
      200,
      rows(body.from_date, body.to_date, startedOn ?? body.from_date, o.today, o.missed),
    )(route);
  });
  await page.route(`${BACKEND}/rest/v1/feedback*`, (route) =>
    o.historyFails
      ? json(500, { message: 'unavailable' })(route)
      : json(
          200,
          (o.feelings ?? []).map((f, i) => ({
            id: i + 1,
            mood: f.mood,
            completions: { scheduled_for: f.day },
          })),
        )(route),
  );
  return { asked };
}

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Main' });

/** Feelings: steady in the first weeks, lighter in the last four. */
const FEELINGS = [
  { day: '2026-10-05', mood: 3 },
  { day: '2026-10-14', mood: 3 },
  { day: '2026-10-21', mood: 2 },
  { day: '2026-11-04', mood: 3 },
  { day: '2026-11-11', mood: 3 },
  { day: '2026-11-25', mood: 4 },
  { day: '2026-12-01', mood: 4 },
  { day: '2026-12-08', mood: 4 },
  { day: '2026-12-15', mood: 5 },
];
const REFLECTIONS = [
  // This week's: on Week, not here.
  { week_start: '2026-12-14', mood: 5, text: 'This week, still being written' },
  { week_start: '2026-12-07', mood: 4, text: 'Mornings felt easier.' },
  { week_start: '2026-11-30', mood: null, text: 'Busy week, but I kept the breathing.' },
  { week_start: '2026-11-23', mood: 3, text: null },
  { week_start: '2026-11-16', mood: 4, text: 'Slept better.' },
  { week_start: '2026-11-09', mood: 2, text: 'A heavy one.' },
  // Nothing written: left out.
  { week_start: '2026-11-02', mood: null, text: '  ' },
];

test.describe('Progress tab @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('opens from its tab with the level, points, streak, twelve weeks, feelings and reflections', async ({
    page,
  }) => {
    const { asked } = await routeAll(page, {
      today: '2026-12-16',
      feelings: FEELINGS,
      reflections: REFLECTIONS,
    });
    await page.goto('/today');
    const tab = tabs(page).getByRole('link', { name: 'Progress' });
    await expect(tab).toBeVisible();
    // The tab's data is asked for from the press, before the click lands.
    await tab.dispatchEvent('pointerdown', { button: 0, isPrimary: true, pointerType: 'mouse' });
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    await tab.click();
    await expect(page).toHaveURL(/\/progress$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Your progress' })).toBeVisible();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    // The sliding light sits on the third tab.
    await expect
      .poll(() =>
        page.locator('.tabbar').evaluate((el) => getComputedStyle(el).getPropertyValue('--tab-index').trim()),
      )
      .toBe('2');

    const facts = page.getByRole('region', { name: 'Level and points' });
    // The best streak is the one standing now, so it is said once.
    await expect(facts.getByRole('term')).toHaveText(['Level', 'Points', 'Streak']);
    await expect(facts.getByRole('definition').nth(2)).toHaveText(/weeks? in a row$/);

    const weeks = page.getByRole('region', { name: 'Twelve weeks' });
    const rings = weeks.getByRole('list', { name: /Your last twelve weeks/ }).getByRole('listitem');
    await expect(rings).toHaveCount(12);
    // The week of 28 September: coaching began on Thursday 1 October.
    await expect(rings.first()).toHaveText(/^28 Sept?Week of 28 September: practised on 4 days$/);
    // This week: Monday partly and Tuesday wholly practised; today a rest day (nothing listed on
    // Today, so the server's rest day stands).
    await expect(rings.last()).toHaveText(/This week: practised on 2 days, 1 rest day$/);
    const points = rings.last().locator('[data-testid="weekring-point"]');
    expect(await points.evaluateAll((els) => els.map((el) => el.getAttribute('data-done')))).toEqual([
      'partial',
      'true',
    ]);
    await expect(rings.last().locator('[data-testid="weekring-rest"]')).toHaveCount(1);
    await expect(rings.last().locator('.orbit-weekring-free')).toHaveCount(0);
    await expect(weeks.getByText(/^You practised on \d+ days in these twelve weeks\./)).toBeVisible();
    await expect(weeks.getByText(/And you took \d+ rest days\. Rest is practice too\./)).toBeVisible();
    // Never a count of what wasn't done.
    await expect(page.locator('main')).not.toContainText(/missed/i);

    const feelings = page.getByRole('region', { name: 'How you’ve felt' });
    await expect(
      feelings.getByText('Most often: Steady. Lately a little lighter than before.'),
    ).toBeVisible();
    await expect(feelings.locator('[data-testid="feel-point"]')).toHaveCount(9);
    await expect(feelings.locator('figcaption li').last()).toHaveText('Week of 14 December: Radiant');

    const reflections = page.getByRole('region', { name: 'Your reflections' });
    const items = reflections.getByRole('listitem');
    await expect(items).toHaveCount(4);
    await expect(items.first()).toContainText('Week of 7 December');
    await expect(items.first()).toContainText('Light');
    await expect(items.first()).toContainText('Mornings felt easier.');
    await expect(reflections).not.toContainText('still being written');
    await reflections.getByRole('button', { name: 'Show earlier reflections' }).click();
    await expect(items).toHaveCount(5);
    await expect(items.nth(4)).toBeFocused();
    await expect(items.nth(4)).toContainText('A heavy one.');
    await expect(reflections.getByRole('button')).toHaveCount(0);

    // No month to sum up mid-month; past months are listed.
    await expect(page.getByRole('heading', { name: /^Your (November|December)$/ })).toHaveCount(0);
    const months = page.getByRole('region', { name: 'Past months' });
    await expect(months.getByRole('heading', { level: 3 })).toHaveText(['November 2026', 'October 2026']);
  });

  test('from the 1st to the 7th, the month just ended leads, and joins the past months after', async ({
    page,
  }) => {
    await routeAll(page, { today: '2026-12-03', feelings: FEELINGS, reflections: REFLECTIONS });
    await page.goto('/progress');
    const month = page.getByRole('region', { name: 'Your November' });
    await expect(month).toBeVisible();
    await expect(month.getByRole('term')).toHaveText([
      'Days practised',
      'Practices done',
      'Rest days',
      'Level reached',
      'Longest streak',
    ]);
    await expect(month.getByText('November, done. Well practised.')).toBeVisible();
    // November: 30 days, 4 of them rest days (6 Oct + 7n), so 26 practised.
    await expect(month.getByRole('definition').first()).toHaveText('26');
    // Its level and streak stand in for the level and points card, never said twice; the twelve
    // weeks come first after it.
    await expect(page.getByRole('region', { name: 'Level and points' })).toHaveCount(0);
    await expect(page.locator('main > :nth-child(3)')).toHaveClass(/progress-weeks/);
    await expect(
      month.getByText('Most often you felt: Steady. A little lighter than in October.'),
    ).toBeVisible();
    // It leads the page, and isn't listed twice.
    await expect(page.locator('main > :nth-child(2)')).toHaveAttribute('aria-labelledby', /.+/);
    await expect(page.locator('main > :nth-child(2)')).toHaveClass(/progress-month/);
    const months = page.getByRole('region', { name: 'Past months' });
    await expect(months.getByRole('heading', { level: 3 })).toHaveText(['October 2026']);
  });

  test('after the 7th the summary is kept in the past months', async ({ page }) => {
    await routeAll(page, { today: '2026-12-08', feelings: FEELINGS });
    await page.goto('/progress');
    await expect(page.getByRole('heading', { level: 1, name: 'Your progress' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Your November' })).toHaveCount(0);
    const november = page.getByRole('region', { name: 'Past months' }).getByRole('listitem').first();
    await expect(november.getByRole('heading', { level: 3 })).toHaveText('November 2026');
    await expect(november.getByRole('definition').first()).toHaveText('26');
  });

  test('today scores the same whether Progress is opened straight away or from Today', async ({ page }) => {
    await routeAll(page, { today: '2026-12-16' });
    await page.goto('/progress');
    const points = page.getByRole('region', { name: 'Level and points' }).getByRole('definition').nth(1);
    await expect(points).toHaveText(/^\d[\d,]*$/);
    const direct = await points.textContent();
    await page.goto('/today');
    await expect(page.getByText('No practices today. Rest is practice too.')).toBeVisible();
    await tabs(page).getByRole('link', { name: 'Progress' }).click();
    await expect(points).toHaveText(direct ?? '');
  });

  test('a best streak longer than the one standing now gets its own line', async ({ page }) => {
    await routeAll(page, {
      today: '2026-12-16',
      settings: { streak_mode: 'daily', weekly_target: 5, pause_days: 2 },
      missed: ['2026-12-10'],
    });
    await page.goto('/progress');
    const facts = page.getByRole('region', { name: 'Level and points' });
    await expect(facts.getByRole('term')).toHaveText(['Level', 'Points', 'Streak', 'Best streak']);
    // 1 October to 9 December, rest days included; then 11 December to today, a rest day.
    await expect(facts.getByRole('definition').nth(2)).toHaveText('6 days in a row');
    await expect(facts.getByRole('definition').nth(3)).toHaveText('70 days in a row');
  });

  test('before coaching has begun, it says so kindly', async ({ page }) => {
    await routeAll(page, { today: '2026-12-08', startedOn: null });
    await page.goto('/progress');
    await expect(page.getByText('Your progress begins with your first day of coaching.')).toBeVisible();
  });

  test('a first quiet stretch: no feelings or reflections yet, and no streak line', async ({ page }) => {
    await routeAll(page, {
      today: '2026-12-08',
      startedOn: '2026-12-07',
      settings: { streak_mode: 'none', weekly_target: 5, pause_days: 2 },
    });
    await page.goto('/progress');
    await expect(page.getByRole('region', { name: 'Level and points' }).getByRole('term')).toHaveText([
      'Level',
      'Points',
    ]);
    await expect(page.getByText('The feelings you share after a practice will gather here.')).toBeVisible();
    await expect(page.getByText('Your weekly reflections will gather here.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Past months' })).toHaveCount(0);
  });

  test('a client who began yesterday sees their own week, not eleven empty ones', async ({ page }) => {
    await routeAll(page, { today: '2026-12-09', startedOn: '2026-12-08' });
    await page.goto('/progress');
    const weeks = page.getByRole('region', { name: 'Your weeks so far' });
    await expect(weeks).toBeVisible();
    const rings = weeks.getByRole('list', { name: /Your weeks since you began/ }).getByRole('listitem');
    await expect(rings).toHaveCount(1);
    await expect(rings.first()).toHaveText(/This week: practised on 1 day$/);
    await expect(weeks.getByText('You practised on 1 day since you began.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Twelve weeks' })).toHaveCount(0);
  });

  test('when feelings and reflections can’t load, the rest shows, with a calm way to try again', async ({
    page,
  }) => {
    await routeAll(page, { today: '2026-12-08', historyFails: true });
    await page.goto('/progress');
    await expect(page.getByRole('region', { name: 'Level and points' })).toBeVisible();
    // Coaching began on 1 October, eleven weeks ago.
    await expect(page.getByRole('region', { name: 'Your weeks so far' })).toBeVisible();
    // In the feelings' own section, in a line at the screen's sizes, with Try again.
    const held = page.getByRole('region', { name: 'How you’ve felt' });
    await expect(held.getByText('Your feelings and reflections didn’t load just now.')).toBeVisible();
    await expect(held.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByText('That didn’t load')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Your reflections' })).toHaveCount(0);
    await page.unroute(`${BACKEND}/rest/v1/feedback*`);
    await page.route(`${BACKEND}/rest/v1/feedback*`, json(200, []));
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(held.getByText('The feelings you share after a practice will gather here.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Your reflections' })).toBeVisible();
  });

  test('Me no longer repeats the level and points', async ({ page }) => {
    await routeAll(page, { today: '2026-12-08' });
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Me' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Your progress' })).toHaveCount(0);
    await expect(page.getByRole('term').filter({ hasText: /^Level$/ })).toHaveCount(0);
  });

  test('nothing on it fails an accessibility scan, in light', async ({ page }) => {
    await routeAll(page, { today: '2026-12-03', feelings: FEELINGS, reflections: REFLECTIONS });
    await page.goto('/progress');
    await expect(page.getByRole('region', { name: 'Your November' })).toBeVisible();
    await settle(page);
    await expectNoViolations(page);
  });
});

test.describe('Progress in Spanish on a 320 px phone, dark @core', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.emulateMedia({ colorScheme: 'dark' });
  });

  test('five tabs fit without cutting a word, and the tab reads in Spanish', async ({ page }) => {
    await routeAll(page, {
      today: '2026-12-03',
      language: 'es',
      feelings: FEELINGS,
      reflections: REFLECTIONS,
    });
    await page.goto('/progress');
    await expect(page.getByRole('heading', { level: 1, name: 'Tu progreso' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Tu noviembre' })).toBeVisible();
    const links = page.getByRole('navigation', { name: 'Principal' }).getByRole('link');
    await expect(links).toHaveText(['Hoy', 'Semana', 'Progreso', 'Sesiones', 'Yo']);
    const boxes = await links.evaluateAll((els) =>
      els.map((el) => {
        const label = el.querySelector('span') as HTMLElement;
        const tab = el.getBoundingClientRect();
        const text = label.getBoundingClientRect();
        return {
          fits:
            label.scrollWidth <= label.clientWidth + 0.5 &&
            text.left >= tab.left - 0.5 &&
            text.right <= tab.right + 0.5,
          left: tab.left,
          right: tab.right,
          width: tab.width,
          height: tab.height,
        };
      }),
    );
    for (const b of boxes) {
      expect(b.fits).toBe(true);
      expect(b.width).toBeGreaterThanOrEqual(44);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }
    // Side by side, never overlapping.
    for (let i = 1; i < boxes.length; i++)
      expect(boxes[i]?.left ?? 0).toBeGreaterThanOrEqual((boxes[i - 1]?.right ?? 0) - 0.5);
    // Nothing on the page is wider than the screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await expectLabelsApart(page, 'Principal');
  });

  test('nothing fails an accessibility scan', async ({ page }) => {
    await routeAll(page, {
      today: '2026-12-03',
      language: 'es',
      feelings: FEELINGS,
      reflections: REFLECTIONS,
    });
    await page.goto('/progress');
    await expect(page.getByRole('region', { name: 'Tu noviembre' })).toBeVisible();
    await expect(
      page.getByText('Lo que más sentiste: Estable. Con algo más de ligereza que en octubre.'),
    ).toBeVisible();
    await settle(page);
    await expectNoViolations(page);
  });
});

test.describe('Progress in English on a 320 px phone', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test('the five tab labels stand apart, each its own word', async ({ page }) => {
    await signIn(page);
    await routeAll(page, { today: '2026-12-08' });
    await page.goto('/progress');
    const links = tabs(page).getByRole('link');
    await expect(links).toHaveText(['Today', 'Week', 'Progress', 'Sessions', 'Me']);
    await expectLabelsApart(page, 'Main');
  });
});

/** Neighbouring tab labels at least 8 px apart, so two never read as one phrase. */
async function expectLabelsApart(page: Page, nav: string) {
  const labels = await page
    .getByRole('navigation', { name: nav })
    .getByRole('link')
    .evaluateAll((els) =>
      els.map((el) => {
        const r = (el.querySelector('span') as HTMLElement).getBoundingClientRect();
        return { text: el.textContent, left: r.left, right: r.right };
      }),
    );
  for (let i = 1; i < labels.length; i++) {
    const before = labels[i - 1] as { text: string; right: number };
    const after = labels[i] as { text: string; left: number };
    expect(after.left - before.right, `${before.text} to ${after.text}`).toBeGreaterThanOrEqual(8);
  }
}

/** Once every entrance has finished: mid-rise, text is still on its way into place. */
async function settle(page: Page) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
}

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`)).toEqual(
    [],
  );
}
