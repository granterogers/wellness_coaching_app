import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { AUTH_STORAGE_KEY, BACKEND, blockBackend, fakeSession, signIn, TEST_USER_ID } from './session';

// Points, levels and the streak on the client's screens (DECISIONS 2026-12-17), against routed
// Supabase answers: the history from progress_days, the coach's settings, a tick that earns points
// on the spot, milestone cards shown once, the streak on Week and the facts on Me.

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

const item = (id: string, title: string) => ({
  item_id: id,
  programme_id: 'p1',
  practice_id: `pr-${id}`,
  type: 'breathwork',
  title_en: title,
  title_es: title,
  instructions_en: null,
  instructions_es: null,
  duration_min: 5,
  media_url: null,
  time_of_day: 'morning',
  sort_order: 1,
  cadence: 'daily',
  status: null,
  rest_day: false,
});

interface Options {
  /** Days of history before today, each with both practices done (30 points a day). */
  fullDays?: number;
  /** Extra done practices on the first day, to land on an exact total. */
  extraDone?: number;
  settings?: { streak_mode: string; weekly_target: number; pause_days: number };
  /** The milestone cards already shown on this device; omitted: none yet. */
  seen?: { level: number; weekly: number; daily: number };
  progressFails?: boolean;
  language?: 'en' | 'es';
  /** The client's day (Europe/London); today by default. */
  today?: string;
  /** How many practices today's list has (2 by default). */
  practices?: number;
}

/** Everything Today, Week, Me and the points read, with a tick and a feeling accepted. */
async function routeAll(page: Page, o: Options = {}) {
  const {
    fullDays = 13,
    extraDone = 0,
    settings = { streak_mode: 'daily', weekly_target: 5, pause_days: 2 },
  } = o;
  const today = o.today ?? isoDay(new Date());
  const startedOn = plusDays(today, -fullDays);
  const asked: string[] = [];
  if (o.seen)
    await page.addInitScript(
      ([key, value]) => {
        localStorage.setItem(key, value);
      },
      [`grw-milestones:${TEST_USER_ID}`, JSON.stringify(o.seen)] as const,
    );
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, (route) =>
    json(200, {
      full_name: 'Ana López',
      locale: o.language ?? 'en',
      timezone: ZONE,
      reminder_time: null,
    })(route),
  );
  await page.route(
    `${BACKEND}/rest/v1/programmes*`,
    json(200, [{ starts_on: startedOn, ends_on: plusDays(today, 60) }]),
  );
  const ticked = new Map<string, string>();
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, (route) =>
    json(
      200,
      [
        item('a', 'Box breathing'),
        item('b', 'Sun salutation'),
        ...Array.from({ length: Math.max(0, (o.practices ?? 2) - 2) }, (_, i) =>
          item(`c${i}`, `Walk ${i + 1}`),
        ),
      ].map((it) => ({
        ...it,
        status: ticked.get(it.item_id) ?? null,
      })),
    )(route),
  );
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, { started_on: startedOn }));
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json(200, { reminders_enabled: true, theme: 'system', ...settings }),
  );
  await page.route(`${BACKEND}/rest/v1/current_consents*`, json(200, []));
  // Me's calendar section (no feed), so Me settles as it would against a real back end.
  await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, json(200, null));
  await page.route(`${BACKEND}/rest/v1/reflections*`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/rpc/progress_days`, async (route) => {
    const body = route.request().postDataJSON() as { from_date: string; to_date: string };
    asked.push(`${body.from_date}..${body.to_date}`);
    if (o.progressFails) return json(500, { message: 'unavailable' })(route);
    const rows = [];
    for (let d = body.from_date; d <= body.to_date; d = plusDays(d, 1))
      rows.push({
        day: d,
        due: 2 + (d === startedOn ? extraDone : 0),
        // Nothing done yet today, nor on a day after it (the client's clock may run past midnight).
        done: d >= today ? 0 : 2 + (d === startedOn ? extraDone : 0),
        partial: 0,
        feelings: 0,
        notes: 0,
        rest: false,
      });
    await json(200, rows)(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, async (route) => {
    const body = route.request().postDataJSON() as { item: string; status: string };
    if (ticked.get(body.item) !== 'done') ticked.set(body.item, body.status);
    await json(200, {})(route);
  });
  await page.route(`${BACKEND}/rest/v1/completions*`, async (route) => {
    if (route.request().method() === 'GET') return json(200, { id: 7 })(route);
    const itemId = new URL(route.request().url()).searchParams.get('programme_item_id')?.replace('eq.', '');
    if (itemId) ticked.delete(itemId);
    await route.fulfill({ status: 204 });
  });
  await page.route(`${BACKEND}/rest/v1/feedback*`, (route) => route.fulfill({ status: 201 }));
  // Week's own reads.
  await page.route(`${BACKEND}/rest/v1/rpc/week_items`, json(200, []));
  await page.route(
    `${BACKEND}/rest/v1/rpc/consistency`,
    json(200, { practised_days: null, scheduled_days: null }),
  );
  await page.route(`${BACKEND}/rest/v1/rest_days*`, json(200, []));
  return { today, startedOn, asked };
}

const card = (page: Page, name: string) =>
  page.locator('.practice', { hasText: name }).getByRole('button', { name: /^Done: / });
const pointsLine = (page: Page) => page.locator('.points-line');
const NONE_TO_SHOW = { level: 99, weekly: 99, daily: 999 };
const seenNow = (page: Page) =>
  page.evaluate((key) => localStorage.getItem(key), `grw-milestones:${TEST_USER_ID}`);
/** Longer than the card's wait after the orbit fills (Points.tsx CARD_DELAY_MS, 700 ms). */
const PAST_CARD_DELAY_MS = 1500;
/** The signed-in session, valid until `until` (for a page whose clock runs ahead of the real one). */
async function sessionUntil(page: Page, until: Date) {
  const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Math.floor(until.getTime() / 1000);
  const session = {
    ...fakeSession(),
    expires_at: exp,
    access_token: `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: TEST_USER_ID, exp, role: 'authenticated', aal: 'aal1' })}.e2e`,
  };
  await page.addInitScript(
    ([key, value]) => {
      localStorage.setItem(key, value);
    },
    [AUTH_STORAGE_KEY, JSON.stringify(session)] as const,
  );
}
/** Scrolls to the foot of the page, as a client reading on would. */
const scrollToEnd = (page: Page) =>
  page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Main' });

/** Probe (scratch branch only): real-time log of the page's event loop, frames and view transitions. */
async function probe(page: Page) {
  await page.addInitScript((loops: boolean) => {
    const w = window as unknown as Record<string, unknown>;
    const realNow = performance.now.bind(performance);
    const realSetTimeout = window.setTimeout.bind(window);
    const realRaf = window.requestAnimationFrame.bind(window);
    const log: string[] = [];
    w.__probe = log;
    const add = (s: string) => log.push(`${realNow().toFixed(0)} ${s}`);
    w.__probeAdd = add;
    const proto = Document.prototype as unknown as { startViewTransition?: (a: unknown) => ViewTransition };
    const orig = proto.startViewTransition;
    if (orig)
      proto.startViewTransition = function (this: Document, arg: unknown) {
        add('svt-call');
        const a = arg as { update?: () => unknown; types?: string[] } | (() => unknown) | undefined;
        const upd = typeof a === 'function' ? a : a?.update;
        const wrapped = upd
          ? () => {
              add('svt-update-start');
              const r = upd();
              add('svt-update-returned');
              return r;
            }
          : undefined;
        const t = orig.call(this, typeof a === 'function' ? wrapped : { ...(a ?? {}), update: wrapped });
        t.updateCallbackDone.then(
          () => add('svt-updated'),
          (e: unknown) => add(`svt-updated-err ${String(e)}`),
        );
        t.ready.then(
          () => add('svt-ready'),
          (e: unknown) => add(`svt-ready-err ${String(e)}`),
        );
        void t.finished.then(() => add('svt-finished'));
        return t;
      };
    if (loops) {
      let frames = 0;
      const frame = () => {
        frames++;
        realRaf(frame);
      };
      realRaf(frame);
      let messages = 0;
      const mc = new MessageChannel();
      mc.port1.onmessage = () => {
        messages++;
        realSetTimeout(() => {
          mc.port2.postMessage(0);
        }, 20);
      };
      mc.port2.postMessage(0);
      const beat = () => {
        add(
          `beat frames=${frames} messages=${messages} vis=${document.visibilityState} path=${location.pathname}`,
        );
        realSetTimeout(beat, 200);
      };
      realSetTimeout(beat, 200);
    }
    for (const type of ['pointerdown', 'click'])
      document.addEventListener(
        type,
        (e) =>
          add(
            `${type} ${(e.target as Element | null)?.closest('a,button')?.textContent.trim().slice(0, 20) ?? ''}`,
          ),
        true,
      );
  }, process.env.PROBE_LOOPS !== '0');
}
async function dumpProbe(page: Page, label: string) {
  const out = await Promise.race([
    page.evaluate(() => ((window as unknown as { __probe?: string[] }).__probe ?? []).join('\n')),
    new Promise<string>((resolve) =>
      setTimeout(() => {
        resolve('(page did not answer in 3 s)');
      }, 3000),
    ),
  ]);
  console.log(`=== PROBE ${label} ${test.info().repeatEachIndex}\n${out}\n=== END`);
}

test.describe('Points @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('Today shows the level and points from the whole history, read in one range', async ({ page }) => {
    // 13 full days at 30 points: 390, level 3 (250 to 450).
    const { asked, startedOn, today } = await routeAll(page, { seen: NONE_TO_SHOW });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 390 points');
    await expect(pointsLine(page)).toHaveCSS('text-transform', 'uppercase');
    expect(asked).toEqual([`${startedOn}..${today}`]);
  });

  test('a tick earns its points on the spot, and finishing the day adds the bonus', async ({ page }) => {
    await routeAll(page, { seen: NONE_TO_SHOW });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 390 points');
    await card(page, 'Box breathing').click();
    await expect(page.locator('.points-gained')).toHaveText('+10');
    await expect(pointsLine(page)).toContainText('400 points');
    await expect(page.locator('.points-line [aria-live]')).toHaveText('10 points earned, 400 in all');
    await page
      .getByRole('dialog', { name: 'How do you feel?' })
      .getByRole('button', { name: 'Steady' })
      .click();
    await card(page, 'Sun salutation').click();
    // 10 for the practice and 10 for every practice done today.
    await expect(page.locator('.points-gained')).toHaveText('+20');
    await expect(pointsLine(page)).toContainText('420 points');
  });

  test('taking a tick back takes the points back without a word', async ({ page }) => {
    await routeAll(page, { seen: NONE_TO_SHOW });
    await page.goto('/today');
    await card(page, 'Box breathing').click();
    await expect(pointsLine(page)).toContainText('400 points');
    await page.getByRole('dialog', { name: 'How do you feel?' }).press('Escape');
    await page.getByRole('button', { name: 'Undo' }).click();
    // At once, well before "+10" would have gone by itself (2.4 s).
    await expect(page.locator('.points-gained')).toHaveCount(0, { timeout: 1000 });
    await expect(page.locator('.points-line [aria-live]')).toHaveText('', { timeout: 1000 });
    await expect(pointsLine(page)).toHaveText('Level 3 · 390 points', { timeout: 1000 });
  });

  test('reaching a level shows its card once, after the orbit fills, and never again', async ({ page }) => {
    // 440 points: 13 full days and 5 more practices on the first day. One tick reaches 450, level 4.
    await page.clock.install();
    await routeAll(page, { extraDone: 5, seen: { level: 3, weekly: 99, daily: 999 } });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 440 points');
    await expect(page.locator('.milestone')).toHaveCount(0);
    await card(page, 'Box breathing').click();
    await page.getByRole('dialog', { name: 'How do you feel?' }).press('Escape');
    const milestone = page
      .locator('.milestone')
      .filter({ has: page.getByRole('heading', { name: 'Level 4' }) });
    await expect(milestone).toBeVisible();
    await expect(milestone).toContainText('This is becoming yours.');
    // Below the list, so no practice moved from under a finger; announced by a region always there.
    const listBottom = await page.locator('.today-list').evaluate((el) => el.getBoundingClientRect().bottom);
    const cardTop = await milestone.evaluate((el) => el.getBoundingClientRect().top);
    expect(cardTop).toBeGreaterThan(listBottom);
    await expect(page.locator('p.sr-only[aria-live="polite"]').filter({ hasText: 'Level 4' })).toHaveCount(1);
    await milestone.getByRole('button', { name: 'Thanks' }).click();
    await expect(milestone).toBeHidden();
    await expect(pointsLine(page)).toBeFocused();
    // Not done after all, then done again: back under level 4 and over it, and no second card.
    await card(page, 'Box breathing').click();
    await expect(pointsLine(page)).toHaveText('Level 3 · 440 points');
    await card(page, 'Box breathing').click();
    await expect(pointsLine(page)).toHaveText('Level 4 · 450 points');
    await page.clock.runFor(PAST_CARD_DELAY_MS);
    await expect(page.locator('.milestone')).toHaveCount(0);
    expect(await seenNow(page)).toBe(JSON.stringify({ level: 4, weekly: 99, daily: 999 }));
  });

  test('leaving Today before a card shows keeps it for next time', async ({ page }) => {
    await probe(page);
    await page.clock.install();
    await routeAll(page, { extraDone: 5, seen: { level: 3, weekly: 99, daily: 999 } });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 440 points');
    // Time stands still from the tick until Today has gone: the card's wait never ends there, so
    // it was never seen and isn't recorded.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 50);
    await card(page, 'Box breathing').click();
    // The total updates on timers too, so the stopped clock moves on in small steps until it
    // shows, far short of the card's wait.
    await expect
      .poll(async () => {
        await page.clock.runFor(10);
        return pointsLine(page).textContent();
      })
      .toContain('450 points');
    await page.evaluate(() => {
      const add = (window as unknown as { __probeAdd: (s: string) => void }).__probeAdd;
      const tick = () => {
        add('fake-timer');
        setTimeout(tick, 250);
      };
      setTimeout(tick, 250);
      add('before-week-click');
    });
    await tabs(page).getByRole('link', { name: 'Week' }).click();
    await page.evaluate(() => {
      (window as unknown as { __probeAdd: (s: string) => void }).__probeAdd('before-resume');
    });
    await page.clock.resume();
    await page.evaluate(() => {
      (window as unknown as { __probeAdd: (s: string) => void }).__probeAdd('after-resume');
    });
    try {
      await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    } finally {
      await dumpProbe(page, 'paused');
    }
    expect(await seenNow(page)).toBe(JSON.stringify({ level: 3, weekly: 99, daily: 999 }));
    await tabs(page).getByRole('link', { name: 'Today' }).click();
    await expect(page.locator('.milestone').getByRole('heading', { name: 'Level 4' })).toBeVisible();
    await scrollToEnd(page);
    await expect.poll(() => seenNow(page)).toBe(JSON.stringify({ level: 4, weekly: 99, daily: 999 }));
  });

  test('probe: the same tap on Week with the clock running', async ({ page }) => {
    await probe(page);
    await page.clock.install();
    await routeAll(page, { extraDone: 5, seen: { level: 3, weekly: 99, daily: 999 } });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 440 points');
    await card(page, 'Box breathing').click();
    await expect(pointsLine(page)).toContainText('450 points');
    await tabs(page).getByRole('link', { name: 'Week' }).click();
    try {
      await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    } finally {
      await dumpProbe(page, 'running');
    }
  });

  test('probe: clock paused, tap on Week once the tick has stopped moving', async ({ page }) => {
    await probe(page);
    await page.clock.install();
    await routeAll(page, { extraDone: 5, seen: { level: 3, weekly: 99, daily: 999 } });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 440 points');
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await card(page, 'Box breathing').click();
    await expect
      .poll(async () => {
        await page.clock.runFor(10);
        return pointsLine(page).textContent();
      })
      .toContain('450 points');
    await page.waitForFunction(
      () => document.getAnimations().every((a) => a.playState !== 'running'),
      undefined,
      { polling: 100 },
    );
    await page.evaluate(() => {
      (window as unknown as { __probeAdd: (s: string) => void }).__probeAdd('still');
    });
    await tabs(page).getByRole('link', { name: 'Week' }).click();
    await page.clock.resume();
    try {
      await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    } finally {
      await dumpProbe(page, 'paused-still');
    }
  });

  test('a card below the fold counts as seen only once it has been on screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install();
    // Five practices put the card below the tab bar on a phone.
    await routeAll(page, { practices: 5, extraDone: 5, seen: { level: 3, weekly: 99, daily: 999 } });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 440 points');
    await card(page, 'Box breathing').click();
    await page.getByRole('dialog', { name: 'How do you feel?' }).press('Escape');
    const milestone = page.locator('.milestone');
    await expect(milestone).toHaveCount(1);
    await page.clock.runFor(PAST_CARD_DELAY_MS);
    await expect(milestone).not.toBeInViewport({ ratio: 1 });
    expect(await seenNow(page)).toBe(JSON.stringify({ level: 3, weekly: 99, daily: 999 }));
    await scrollToEnd(page);
    await expect.poll(() => seenNow(page)).toBe(JSON.stringify({ level: 4, weekly: 99, daily: 999 }));
  });

  test('a tick made offline counts at once, on Today and on Me', async ({ page, context }) => {
    await routeAll(page, { seen: NONE_TO_SHOW });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 390 points');
    // Me's code arrives once Today is idle (on a device the service worker keeps it; Playwright's
    // WebKit has none): it is there before going offline, as in route-error.spec.ts.
    await expect
      .poll(() =>
        page.evaluate(() =>
          performance.getEntriesByType('resource').some((e) => /\/assets\/Me-[^/]+\.js$/.test(e.name)),
        ),
      )
      .toBe(true);
    await context.setOffline(true);
    await card(page, 'Box breathing').click();
    await expect(page.locator('.points-gained')).toHaveText('+10');
    await expect(pointsLine(page)).toContainText('400 points');
    await page.getByRole('dialog', { name: 'How do you feel?' }).press('Escape');
    await tabs(page).getByRole('link', { name: 'Me' }).click();
    const facts = page.getByRole('region', { name: 'Your progress' });
    await expect(facts.getByRole('definition').nth(1)).toHaveText('400');
  });

  test('a rest day taken after finishing everything never lowers the day’s points', async ({ page }) => {
    await routeAll(page, { seen: NONE_TO_SHOW });
    // The rest day waits on this device (no connection for it), as the screen counts it at once.
    await page.route(`${BACKEND}/rest/v1/rest_days*`, (route) => route.abort('internetdisconnected'));
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 390 points');
    const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
    await card(page, 'Box breathing').click();
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();
    await card(page, 'Sun salutation').click();
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(pointsLine(page)).toContainText('420 points');
    await page.getByRole('button', { name: 'Take a rest day' }).click();
    await expect(page.getByRole('img', { name: 'Rest day' })).toBeVisible();
    // Still 420: the full day keeps its bonus (not 415, the rest day's 5 in its place).
    await expect(pointsLine(page)).toHaveText('Level 3 · 420 points');
    await page.waitForTimeout(500);
    await expect(pointsLine(page)).toHaveText('Level 3 · 420 points');
  });

  test('after midnight the new day is scored, and the history read again up to it', async ({ page }) => {
    const today = isoDay(new Date());
    // Europe/London in winter is UTC: a minute to midnight on the client's day.
    await page.clock.install({ time: new Date(`${today}T23:59:00Z`) });
    await sessionUntil(page, new Date(`${plusDays(today, 2)}T00:00:00Z`));
    const { asked, startedOn } = await routeAll(page, { today, seen: NONE_TO_SHOW });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Level 3 · 390 points');
    await page.clock.runFor(120_000);
    const tomorrow = plusDays(today, 1);
    await expect.poll(() => asked).toContain(`${startedOn}..${tomorrow}`);
    await card(page, 'Box breathing').click();
    await expect(page.locator('.points-gained')).toHaveText('+10');
    await expect(pointsLine(page)).toContainText('400 points');
  });

  test('on a first open, several marks already passed show as the latest card', async ({ page }) => {
    // Level 3 and a 13-day daily streak (the 7-day mark) reached before this device kept a record.
    await page.clock.install();
    await routeAll(page);
    await page.goto('/today');
    await expect(page.getByRole('heading', { name: '7 days in a row' })).toBeVisible();
    await expect(page.locator('.milestone')).toHaveCount(1);
    await scrollToEnd(page);
    await expect.poll(() => seenNow(page)).toBe(JSON.stringify({ level: 3, weekly: 0, daily: 7 }));
    await page.reload();
    await expect(pointsLine(page)).toHaveText('Level 3 · 390 points');
    await page.clock.runFor(PAST_CARD_DELAY_MS);
    await expect(page.locator('.milestone')).toHaveCount(0);
  });

  test('Week shows the streak in words', async ({ page }) => {
    await routeAll(page, { seen: NONE_TO_SHOW });
    await page.goto('/week');
    // Today hasn't counted yet and never breaks it: the 13 days before.
    await expect(page.locator('.week-streak')).toHaveText('13 days in a row');
  });

  test('no streak on Week when the coach turned it off', async ({ page }) => {
    await routeAll(page, {
      seen: NONE_TO_SHOW,
      settings: { streak_mode: 'none', weekly_target: 5, pause_days: 2 },
    });
    // Me first: its facts show the points have loaded (and no best streak), so Week renders from
    // them at once.
    await page.goto('/me');
    const facts = page.getByRole('region', { name: 'Your progress' });
    await expect(facts.getByRole('term')).toHaveText(['Level', 'Points']);
    await tabs(page).getByRole('link', { name: 'Week' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible();
    await expect(page.locator('.week-streak')).toHaveCount(0);
  });

  test('a weekly streak not yet begun reads as a fresh start, never as missing', async ({ page }) => {
    await routeAll(page, {
      fullDays: 0,
      seen: NONE_TO_SHOW,
      settings: { streak_mode: 'weekly', weekly_target: 5, pause_days: 2 },
    });
    await page.goto('/week');
    await expect(page.locator('.week-streak')).toHaveText('Every week is a fresh start');
  });

  test('Me lists the level, points and best streak', async ({ page }) => {
    await routeAll(page, { seen: NONE_TO_SHOW });
    await page.goto('/me');
    const facts = page.getByRole('region', { name: 'Your progress' });
    await expect(facts.getByRole('definition')).toHaveText(['3', '390', '13 days in a row']);
    await expect(facts.getByRole('term')).toHaveText(['Level', 'Points', 'Best streak']);
  });

  test('when the points can’t load, Today works as before and says nothing about them', async ({ page }) => {
    const { asked } = await routeAll(page, { progressFails: true, seen: NONE_TO_SHOW });
    await page.goto('/today');
    // Asked twice (one retry), both refused.
    await expect.poll(() => asked.length).toBe(2);
    await expect(card(page, 'Box breathing')).toBeVisible();
    await card(page, 'Box breathing').click();
    await expect(card(page, 'Box breathing')).toHaveAttribute('aria-pressed', 'true');
    await expect(pointsLine(page)).toHaveCount(0);
  });

  test('in Spanish and dark, with a card showing, nothing fails an accessibility scan', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await routeAll(page, { language: 'es', seen: { level: 2, weekly: 99, daily: 999 } });
    await page.goto('/today');
    await expect(pointsLine(page)).toHaveText('Nivel 3 · 390 puntos');
    await expect(page.getByRole('heading', { name: 'Nivel 3' })).toBeVisible();
    // Once the card has finished rising: mid-fade its text is still on its way to full contrast.
    await page
      .locator('.milestone')
      .evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
