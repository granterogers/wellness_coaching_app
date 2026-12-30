import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type Route } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import AxeBuilder from '@axe-core/playwright';
import { AUTH_STORAGE_KEY, BACKEND, blockBackend, fakeSession, signIn } from './session';

// Me (brief §8): language, theme, time zone, reminder, privacy consents and sign-out, against
// routed Supabase answers. Every call is routed; anything else is refused.

test.use({ serviceWorkers: 'block' });

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface Server {
  profile: { full_name: string; locale: string; timezone: string; reminder_time: string | null };
  settings: { reminders_enabled: boolean; theme: string };
  consents: {
    kind: string;
    granted: boolean;
    policy_version: string;
    granted_at: string | null;
    withdrawn_at: string | null;
  }[];
}

/**
 * Routes Me's reads and writes, keeping the server's state. `fail: 'refused'` answers every write
 * with an error; `fail: 'offline'` drops it as if the connection were gone.
 */
async function routeMe(page: Page, { fail }: { fail?: 'refused' | 'offline' } = {}) {
  const refuse = (route: Route) =>
    fail === 'offline' ? route.abort('internetdisconnected') : json(503, { message: 'unavailable' })(route);
  const server: Server = {
    profile: { full_name: 'Ana López', locale: 'en', timezone: 'Europe/London', reminder_time: '08:00:00' },
    settings: { reminders_enabled: true, theme: 'system' },
    consents: [
      {
        kind: 'health_data',
        granted: true,
        policy_version: '2026-12',
        granted_at: '2026-12-01T09:00:00Z',
        withdrawn_at: null,
      },
    ],
  };
  const writes: { path: string; method: string; body: unknown }[] = [];
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(200, server.profile)(route);
    writes.push({ path: 'profiles', method: req.method(), body: req.postDataJSON() });
    if (fail) return refuse(route);
    Object.assign(server.profile, req.postDataJSON());
    await json(200, [{ id: 'me' }])(route);
  });
  await page.route(`${BACKEND}/rest/v1/client_settings*`, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(200, server.settings)(route);
    writes.push({ path: 'client_settings', method: req.method(), body: req.postDataJSON() });
    if (fail) return refuse(route);
    Object.assign(server.settings, req.postDataJSON());
    await json(200, [{ client_id: 'me' }])(route);
  });
  await page.route(`${BACKEND}/rest/v1/current_consents*`, (route) => json(200, server.consents)(route));
  // The calendar section (no feed), so Me settles as it would against a real back end.
  await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, json(200, null));
  await page.route(`${BACKEND}/rest/v1/consents*`, async (route) => {
    const body = route.request().postDataJSON() as { kind: string; granted: boolean; policy_version: string };
    writes.push({ path: 'consents', method: 'POST', body });
    if (fail) return refuse(route);
    const at = new Date().toISOString();
    server.consents = [
      ...server.consents.filter((c) => c.kind !== body.kind),
      {
        kind: body.kind,
        granted: body.granted,
        policy_version: body.policy_version,
        granted_at: body.granted ? at : null,
        withdrawn_at: body.granted ? null : at,
      },
    ];
    await route.fulfill({ status: 201 });
  });
  return { server, writes };
}

/**
 * How Me's checkboxes look, folded to one entry per distinct look: 'drawn in the theme' is a drawn
 * box (not the browser's) on the surface, or in the accent fill once ticked.
 */
function checkboxes(page: Page) {
  return page.locator('main input[type="checkbox"]').evaluateAll((inputs) => {
    const probe = (token: string) => {
      const div = document.createElement('div');
      div.style.background = `var(${token})`;
      document.body.append(div);
      const colour = getComputedStyle(div).backgroundColor;
      div.remove();
      return colour;
    };
    const looks = inputs.map((input) => {
      const style = getComputedStyle(input);
      const ticked = (input as HTMLInputElement).checked;
      const want = probe(ticked ? '--color-accent-fill' : '--color-surface');
      if (style.appearance !== 'none') return 'the browser’s own';
      if (style.backgroundColor !== want) return `${style.backgroundColor}, not ${want}`;
      // The tick shows only when ticked (scaled to nothing otherwise).
      const tick = getComputedStyle(input, '::before');
      const shown = tick.transform === 'none' || tick.transform === 'matrix(1, 0, 0, 1, 0, 0)';
      if (tick.maskImage === 'none' && tick.getPropertyValue('-webkit-mask-image') === 'none')
        return 'no tick';
      return shown === ticked
        ? 'drawn in the theme'
        : `tick ${shown ? 'shown' : 'hidden'} when ${ticked ? 'ticked' : 'not'}`;
    });
    return [...new Set(looks)];
  });
}

test.describe('Me @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('shows the settings and what the client has agreed to', async ({ page }) => {
    await routeMe(page);
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Me' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Language' }).getByLabel('English')).toBeChecked();
    await expect(page.getByRole('group', { name: 'Appearance' }).getByLabel('Device')).toBeChecked();
    await expect(page.getByLabel('Time zone')).toHaveValue('Europe/London');
    await expect(page.getByLabel('Daily reminder')).toHaveValue('08:00');
    const health = page.getByRole('listitem', { name: 'Your practice and how it felt' });
    await expect(health).toContainText('Given on 1 December 2026');
    await expect(page.getByRole('listitem', { name: 'Voice notes' })).toContainText('Not given');

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations).toEqual([]);
  });

  test('Me keeps to three type sizes, and its checkboxes are drawn in the theme', async ({ page }) => {
    await routeMe(page);
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 2, name: 'Your calendar' })).toBeVisible();
    const sizes = await page.evaluate(() => {
      const seen = new Set<string>();
      const walker = document.createTreeWalker(
        document.querySelector('main') ?? document.body,
        NodeFilter.SHOW_TEXT,
      );
      while (walker.nextNode()) {
        const el = walker.currentNode.parentElement;
        // Text typed in a field doesn't count (design-direction: the 16 px input floor wins).
        if (!walker.currentNode.textContent?.trim() || !el || el.closest('input, select, textarea')) continue;
        if (el.checkVisibility()) seen.add(getComputedStyle(el).fontSize);
      }
      return [...seen];
    });
    expect(sizes.length, sizes.join(' ')).toBeLessThanOrEqual(3);

    // Never the browser's own white or grey box: a surface box, or the accent fill once ticked.
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      // Polled: the box eases between themes.
      await expect.poll(() => checkboxes(page), { message: scheme }).toEqual(['drawn in the theme']);
    }
    // Unticked too (Gentle reminders is on in this fixture).
    await page.getByRole('checkbox').first().click();
    await expect(page.getByRole('checkbox').first()).not.toBeChecked();
    await expect.poll(() => checkboxes(page)).toEqual(['drawn in the theme']);
    // Forced colours: the system's own box.
    await page.emulateMedia({ forcedColors: 'active' });
    await expect.poll(() => checkboxes(page)).toEqual(['the browser’s own']);
  });

  test('switching to Spanish changes the app at once, saves it, and keeps it on this device', async ({
    page,
  }) => {
    const { writes } = await routeMe(page);
    await page.goto('/me');
    await page.getByRole('group', { name: 'Language' }).getByText('Español').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Yo' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('status').first()).toHaveText('Guardado');
    expect(writes).toContainEqual({ path: 'profiles', method: 'PATCH', body: { locale: 'es' } });
    // Opened again offline: Spanish from the first paint, before anything loads.
    await page.route(`${BACKEND}/rest/v1/profiles*`, (route) => route.abort('internetdisconnected'));
    await page.goto('/today');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  });

  test('a chosen theme applies at once and is saved', async ({ page }) => {
    const { writes } = await routeMe(page);
    await page.goto('/me');
    await page.getByRole('group', { name: 'Appearance' }).getByText('Dark').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect
      .poll(() => writes)
      .toContainEqual({ path: 'client_settings', method: 'PATCH', body: { theme: 'dark' } });
    await page.getByRole('group', { name: 'Appearance' }).getByText('Device').click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
  });

  test('time zone, reminder time and reminders are saved', async ({ page }) => {
    const { writes } = await routeMe(page);
    await page.goto('/me');
    await page.getByLabel('Time zone').selectOption('Europe/Madrid');
    await expect
      .poll(() => writes)
      .toContainEqual({
        path: 'profiles',
        method: 'PATCH',
        body: { timezone: 'Europe/Madrid' },
      });
    const save = page.getByRole('button', { name: 'Save reminder time' });
    await expect(save).toBeDisabled();
    await page.getByLabel('Daily reminder').fill('07:30');
    await save.click();
    await expect
      .poll(() => writes)
      .toContainEqual({ path: 'profiles', method: 'PATCH', body: { reminder_time: '07:30' } });
    const reminders = page.getByLabel('Gentle reminders');
    await reminders.click();
    await expect(reminders).not.toBeChecked();
    await expect
      .poll(() => writes)
      .toContainEqual({
        path: 'client_settings',
        method: 'PATCH',
        body: { reminders_enabled: false },
      });
  });

  test('withdrawing consent asks first, then records it; it can be given again', async ({ page }) => {
    const { writes } = await routeMe(page);
    await page.goto('/me');
    const health = page.getByRole('listitem', { name: 'Your practice and how it felt' });
    await health.getByRole('button', { name: 'Withdraw' }).click();
    await expect(health).toContainText('logging pauses until you give consent again');
    await health.getByRole('button', { name: 'Keep it' }).click();
    expect(writes).toEqual([]);

    await health.getByRole('button', { name: 'Withdraw' }).click();
    await health.getByRole('button', { name: 'Yes, withdraw' }).click();
    await expect(health).toContainText('Withdrawn on');
    expect(writes).toContainEqual({
      path: 'consents',
      method: 'POST',
      body: expect.objectContaining({
        kind: 'health_data',
        granted: false,
        policy_version: '2026-12',
      }) as unknown,
    });

    await health.getByRole('button', { name: 'Give consent' }).click();
    await expect(health).toContainText('Given on');
  });

  test('the calendar section arriving late moves nothing above it under a tap', async ({ page }) => {
    await routeMe(page);
    // The calendar section loads on its own, after the rest of Me: hold its answer back.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, async (route) => {
      await held;
      await json(200, null)(route);
    });
    await page.goto('/me');
    const health = page.getByRole('listitem', { name: 'Your practice and how it felt' });
    const withdraw = health.getByRole('button', { name: 'Withdraw' });
    await expect(withdraw).toBeVisible();
    // This device's reminders row appears on its own too: measure once it's there.
    await expect(page.getByRole('group', { name: 'Reminders on this device' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const before = await withdraw.boundingBox();
    release();
    await expect(page.getByRole('button', { name: 'Add to my calendar' })).toBeVisible();
    await expect(page.locator('.skeleton')).toHaveCount(0);
    expect(await withdraw.boundingBox()).toEqual(before);
  });

  test('slow calendar code leaves the section out of this visit rather than moving the page', async ({
    page,
  }) => {
    await routeMe(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let served = false;
    await page.route('**/assets/CalendarFeed-*.js', async (route) => {
      await held;
      await route.continue();
      served = true;
    });
    // The app starts loading it once the page has loaded; Me is opened from the tabs after that.
    await page.goto('/today');
    const tabs = page.getByRole('navigation', { name: 'Main' });
    await tabs.getByRole('link', { name: 'Me' }).click();
    // Me shows after a moment's wait, without the section.
    const signOut = page.getByRole('button', { name: 'Sign out' });
    await expect(page.getByRole('listitem', { name: 'Your practice and how it felt' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Reminders on this device' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const before = await signOut.boundingBox();
    release();
    await expect.poll(() => served).toBe(true);
    // The code has arrived and run (its strings are added when it loads), and the page has painted.
    await page.waitForFunction(() =>
      performance.getEntriesByType('resource').some((e) => e.name.includes('/CalendarFeed-')),
    );
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              resolve();
            }),
          ),
        ),
    );
    await expect(page.getByRole('heading', { level: 2, name: 'Your calendar' })).toHaveCount(0);
    expect(await signOut.boundingBox()).toEqual(before);
    // The next visit to Me has it.
    await tabs.getByRole('link', { name: 'Today' }).click();
    await tabs.getByRole('link', { name: 'Me' }).click();
    await expect(page.getByRole('button', { name: 'Add to my calendar' })).toBeVisible();
  });

  test('opened straight away with its calendar code held, Me shows without the section', async ({ page }) => {
    await routeMe(page);
    await page.route('**/assets/CalendarFeed-*.js', () => new Promise<void>(() => undefined));
    await page.goto('/me', { waitUntil: 'commit' });
    await expect(page.getByRole('listitem', { name: 'Your practice and how it felt' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Your calendar' })).toHaveCount(0);
  });

  test('a change the server refuses is put back, and the client is told', async ({ page }) => {
    const { writes } = await routeMe(page, { fail: 'refused' });
    await page.goto('/me');
    await page.getByRole('group', { name: 'Appearance' }).getByText('Dark').click();
    await expect(
      page.getByText('That didn’t save. Try again later, and tell your coach if it keeps happening.').first(),
    ).toBeVisible();
    await expect(page.getByRole('group', { name: 'Appearance' }).getByLabel('Device')).toBeChecked();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
    expect(writes.map((w) => w.path)).toEqual(['client_settings']);

    const voice = page.getByRole('listitem', { name: 'Voice notes' });
    await voice.getByRole('button', { name: 'Give consent' }).click();
    await expect(voice).toContainText('That didn’t save');
    await expect(voice).toContainText('Not given');
  });

  test('a change that cannot reach the server is put back, and the client is told to check the connection', async ({
    page,
  }) => {
    await routeMe(page, { fail: 'offline' });
    await page.goto('/me');
    await page.getByRole('group', { name: 'Appearance' }).getByText('Dark').click();
    await expect(
      page.getByText('That didn’t save. Check your connection and try again.').first(),
    ).toBeVisible();
    await expect(page.getByRole('group', { name: 'Appearance' }).getByLabel('Device')).toBeChecked();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
  });

  test('the language chosen on this device is there from the first paint, before anything loads', async ({
    page,
  }) => {
    await routeMe(page);
    await page.goto('/me');
    await page.getByRole('group', { name: 'Language' }).getByText('Español').click();
    await expect(page.getByRole('status').first()).toHaveText('Guardado');
    // Nothing answers now: whatever the page shows comes from this device alone.
    await page.route(`${BACKEND}/**`, (route) => route.abort('internetdisconnected'));
    await page.goto('/today', { waitUntil: 'domcontentloaded' });
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('es');
  });

  test('withdrawing voice-note consent says the notes already sent will be deleted', async ({ page }) => {
    const { server } = await routeMe(page);
    server.consents.push({
      kind: 'voice_notes',
      granted: true,
      policy_version: '2026-12',
      granted_at: '2026-12-02T09:00:00Z',
      withdrawn_at: null,
    });
    await page.goto('/me');
    const voice = page.getByRole('listitem', { name: 'Voice notes' });
    await voice.getByRole('button', { name: 'Withdraw' }).click();
    await expect(voice.getByRole('group')).toContainText('already sent will be deleted within a day');
    await expect(voice.getByRole('group').locator('p')).toBeFocused();
  });

  test('opened from a ?lang= link, the language on screen is shown as chosen and the account’s own can be picked', async ({
    page,
  }) => {
    const { writes } = await routeMe(page);
    await page.goto('/me?lang=es');
    await expect(page.getByRole('heading', { level: 1, name: 'Yo' })).toBeVisible();
    const language = page.getByRole('group', { name: 'Idioma' });
    await expect(language.getByLabel('Español')).toBeChecked();
    await language.getByText('English').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Me' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('group', { name: 'Language' }).getByLabel('English')).toBeChecked();
    expect(new URL(page.url()).searchParams.has('lang')).toBe(false);
    await expect
      .poll(() => writes)
      .toContainEqual({ path: 'profiles', method: 'PATCH', body: { locale: 'en' } });
  });

  test('giving consent again after no answer sends the same change, so it is recorded once', async ({
    page,
  }) => {
    const { writes } = await routeMe(page);
    const lost: unknown[] = [];
    // The first attempt reaches no one; later ones go to the routed server above.
    await page.route(`${BACKEND}/rest/v1/consents*`, async (route) => {
      if (lost.length > 0) return route.fallback();
      lost.push(route.request().postDataJSON());
      await route.abort('internetdisconnected');
    });
    await page.goto('/me');
    const voice = page.getByRole('listitem', { name: 'Voice notes' });
    const give = voice.getByRole('button', { name: 'Give consent' });
    await give.click();
    await expect(voice).toContainText('Check your connection');
    await expect(give).toBeFocused();
    await give.click();
    await expect(voice).toContainText('Given on');
    // Focus stays on the row's button, now offering to withdraw.
    await expect(voice.getByRole('button', { name: 'Withdraw' })).toBeFocused();
    const sentAgain = writes.find((w) => w.path === 'consents')?.body as { client_generated_id: string };
    expect(sentAgain.client_generated_id).toBe(
      (lost[0] as { client_generated_id: string }).client_generated_id,
    );
  });

  test('the reminder field follows the server until the client edits it', async ({ page }) => {
    const { server } = await routeMe(page);
    await page.goto('/me');
    const field = page.getByLabel('Daily reminder');
    const reminders = page.getByLabel('Gentle reminders');
    await expect(field).toHaveValue('08:00');
    // Changed on another device; any save here reloads Me.
    server.profile.reminder_time = '07:00:00';
    await reminders.click();
    await expect(field).toHaveValue('07:00');
    await expect(page.getByRole('button', { name: 'Save reminder time' })).toBeDisabled();
    await field.fill('06:45');
    server.profile.reminder_time = '09:00:00';
    await reminders.click();
    await expect(reminders).toBeChecked();
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await expect(field).toHaveValue('06:45');
  });

  test('every save is announced, even a second "Saved" in a row', async ({ page }) => {
    await routeMe(page);
    await page.goto('/me');
    const status = page.getByRole('status').first();
    await page.getByRole('group', { name: 'Appearance' }).getByText('Dark').click();
    await expect(status).toHaveText('Saved');
    const first = await status.locator('span').elementHandle();
    await page.getByRole('group', { name: 'Appearance' }).getByText('Light').click();
    await expect.poll(() => first.evaluate((n) => n.isConnected)).toBe(false);
    await expect(status).toHaveText('Saved');
  });
});

test.describe('Me: what a failed save leaves', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('a reminder time that doesn’t save stays in the field, ready to send again', async ({ page }) => {
    const { writes } = await routeMe(page, { fail: 'refused' });
    await page.goto('/me');
    const field = page.getByLabel('Daily reminder');
    await expect(field).toHaveValue('08:00');
    await field.fill('09:30');
    await page.getByRole('button', { name: 'Save reminder time' }).click();
    await expect(page.getByRole('status').first()).toHaveText(
      'That didn’t save. Try again later, and tell your coach if it keeps happening.',
    );
    await expect(field).toHaveValue('09:30');
    await expect(page.getByRole('button', { name: 'Save reminder time' })).toBeEnabled();
    expect(writes).toEqual([{ path: 'profiles', method: 'PATCH', body: { reminder_time: '09:30' } }]);
  });

  test('once it saves, the field follows the server again', async ({ page }) => {
    const { server } = await routeMe(page);
    await page.goto('/me');
    const field = page.getByLabel('Daily reminder');
    await field.fill('09:30');
    await page.getByRole('button', { name: 'Save reminder time' }).click();
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await expect(page.getByRole('button', { name: 'Save reminder time' })).toBeDisabled();
    // Changed on another device; any save here reloads Me.
    server.profile.reminder_time = '07:15:00';
    await page.getByLabel('Gentle reminders').click();
    await expect(field).toHaveValue('07:15');
  });
});

test.describe('Me: the reminder field and the server', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('typing the server’s own time back follows the server again', async ({ page }) => {
    const { server } = await routeMe(page);
    await page.goto('/me');
    const field = page.getByLabel('Daily reminder');
    await field.fill('09:30');
    await field.fill('08:00');
    await expect(page.getByRole('button', { name: 'Save reminder time' })).toBeDisabled();
    // Changed on another device; any save here reloads Me.
    server.profile.reminder_time = '07:15:00';
    await page.getByLabel('Gentle reminders').click();
    await expect(field).toHaveValue('07:15');
  });

  test('a time typed while the last one is still saving stays in the field', async ({ page }) => {
    const { writes } = await routeMe(page);
    // The first reminder save waits until released; everything else answers at once.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding = true;
    await page.route(`${BACKEND}/rest/v1/profiles*`, async (route) => {
      if (route.request().method() === 'PATCH' && holding) {
        holding = false;
        await held;
      }
      await route.fallback();
    });
    await page.goto('/me');
    const field = page.getByLabel('Daily reminder');
    await field.fill('09:30');
    await page.getByRole('button', { name: 'Save reminder time' }).click();
    await expect.poll(() => holding).toBe(false);
    await field.fill('10:15');
    release();
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await expect(field).toHaveValue('10:15');
    await expect(page.getByRole('button', { name: 'Save reminder time' })).toBeEnabled();
    expect(writes).toEqual([{ path: 'profiles', method: 'PATCH', body: { reminder_time: '09:30' } }]);
  });
});

test.describe('Me on a device that spells its zone the old way', () => {
  test.use({ timezoneId: 'Asia/Calcutta' });

  test('Asia/Calcutta and Asia/Kolkata are one zone: listed once, and not offered again', async ({
    page,
  }) => {
    await signIn(page);
    const { server } = await routeMe(page);
    server.profile.timezone = 'Asia/Kolkata';
    await page.goto('/me');
    const zone = page.getByLabel('Time zone');
    await expect(zone).toHaveValue('Asia/Kolkata');
    await expect(page.getByRole('button', { name: /Use this device’s time zone/ })).toHaveCount(0);
    const values = await zone
      .locator('option')
      .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
    expect(values.filter((v) => v === 'Asia/Kolkata')).toHaveLength(1);
    expect(values).not.toContain('Asia/Calcutta');
    expect(new Set(values).size).toBe(values.length);
  });

  test('a profile saved with the old spelling shows by today’s name, and is not offered again', async ({
    page,
  }) => {
    await signIn(page);
    const { server } = await routeMe(page);
    server.profile.timezone = 'Asia/Calcutta';
    await page.goto('/me');
    await expect(page.getByLabel('Time zone')).toHaveValue('Asia/Kolkata');
    await expect(page.getByRole('button', { name: /Use this device’s time zone/ })).toHaveCount(0);
  });
});

test.describe('Me in Spanish on the narrowest phone', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test('every segment fits inside its control, and every control inside its section', async ({ page }) => {
    await signIn(page);
    const { server } = await routeMe(page);
    server.profile.locale = 'es';
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await page.goto('/me');
    await expect(page.getByRole('group', { name: 'Apariencia' }).getByText('Dispositivo')).toBeVisible();
    const overflow = await page.locator('main .segmented').evaluateAll((groups) =>
      groups.flatMap((group) => {
        const box = group.getBoundingClientRect();
        const section = (group.closest('.me-section') ?? document.body).getBoundingClientRect();
        const out: string[] = [];
        if (box.right > section.right + 0.5 || box.left < section.left - 0.5)
          out.push(`${group.textContent}: control past its section`);
        for (const segment of group.querySelectorAll('.segment')) {
          const s = segment.getBoundingClientRect();
          if (
            s.right > box.right + 0.5 ||
            s.left < box.left - 0.5 ||
            segment.scrollWidth > segment.clientWidth
          )
            out.push(`${segment.textContent}: past its control`);
        }
        return out;
      }),
    );
    expect(overflow).toEqual([]);
    // Each control on one line: no segment wraps below the others.
    const wrapped = await page.locator('main .segmented').evaluateAll((groups) =>
      groups
        .filter((group) => {
          const tops = [...group.querySelectorAll<HTMLElement>('.segment')].map((s) => s.offsetTop);
          return new Set(tops).size > 1;
        })
        .map((group) => group.textContent),
    );
    expect(wrapped).toEqual([]);
  });
});

test.describe('Me on a device in another time zone', () => {
  test.use({ timezoneId: 'Europe/Madrid' });

  test('using the device’s time zone saves it and keeps focus on the time zone', async ({ page }) => {
    await signIn(page);
    const { writes } = await routeMe(page);
    await page.goto('/me');
    await page.getByRole('button', { name: 'Use this device’s time zone (Europe/Madrid)' }).click();
    await expect(page.getByLabel('Time zone')).toHaveValue('Europe/Madrid');
    await expect(page.getByLabel('Time zone')).toBeFocused();
    await expect
      .poll(() => writes)
      .toContainEqual({ path: 'profiles', method: 'PATCH', body: { timezone: 'Europe/Madrid' } });
  });
});

test.describe('Download my data @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('saves one ZIP with the data and the audio of each voice note', async ({ page }) => {
    await routeMe(page);
    const exported = {
      profile: { full_name: 'Ana López' },
      voice_notes: [
        { id: 1, storage_path: 'me/a1.m4a' },
        { id: 2, storage_path: 'me/a2.webm' },
      ],
    };
    await page.route(`${BACKEND}/rest/v1/rpc/export_my_data*`, json(200, exported));
    const fetched: string[] = [];
    await page.route(`${BACKEND}/storage/v1/object/**`, (route) => {
      const url = route.request().url();
      fetched.push(url);
      // The second upload never landed.
      if (url.includes('a2.webm'))
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: '404',
            error: 'not_found',
            message: 'Object not found',
            code: 'NoSuchKey',
          }),
        });
      return route.fulfill({ status: 200, contentType: 'audio/mp4', body: Buffer.from('first note') });
    });
    await page.goto('/me');
    const saved = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download my data' }).click();
    const download = await saved;
    expect(download.suggestedFilename()).toMatch(/^gr-wellness-my-data-\d{4}-\d{2}-\d{2}\.zip$/);
    const zip = unzipSync(new Uint8Array(await readFile(await download.path())));
    expect(Object.keys(zip).sort()).toEqual(['my-data.json', 'voice-notes/a1.m4a']);
    expect(JSON.parse(strFromU8(zip['my-data.json'] as Uint8Array))).toEqual(exported);
    expect(strFromU8(zip['voice-notes/a1.m4a'] as Uint8Array)).toBe('first note');
    await expect(page.getByText('Your download has started.')).toBeVisible();
    // Fetched with the client's own session: no signed link is made.
    expect(fetched.every((u) => !u.includes('/object/sign/'))).toBe(true);
  });

  test('says so calmly when the download cannot be put together', async ({ page }) => {
    await routeMe(page);
    await page.route(`${BACKEND}/rest/v1/rpc/export_my_data*`, (route) =>
      route.abort('internetdisconnected'),
    );
    await page.goto('/me');
    await page.getByRole('button', { name: 'Download my data' }).click();
    await expect(
      page.getByText('We couldn’t put your download together. Check your connection and try again.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download my data' })).toBeEnabled();
  });
});

test.describe('Delete my account @core', () => {
  /** Signed in on every page but sign-in, so leaving after the deletion is seen as it happens. */
  async function signInUntilLeaving(page: Page) {
    const session = fakeSession();
    await page.addInitScript(
      ([key, value, activatedKey, onboardedKey]) => {
        if (location.pathname === '/join') return;
        localStorage.setItem(key, value);
        localStorage.setItem(activatedKey, '1');
        localStorage.setItem(onboardedKey, '1');
      },
      [
        AUTH_STORAGE_KEY,
        JSON.stringify(session),
        `grw-activated:${session.user.id}`,
        `grw-onboarded:${session.user.id}`,
      ] as const,
    );
  }

  test('asks twice, can be kept at either step, then deletes and signs out', async ({ page }) => {
    await signInUntilLeaving(page);
    await routeMe(page);
    const sent: unknown[] = [];
    await page.route(`${BACKEND}/functions/v1/delete-account`, async (route) => {
      sent.push(route.request().postDataJSON());
      await json(200, { deleted: true })(route);
    });
    await page.clock.install();
    await page.goto('/me');
    const section = page.getByRole('region', { name: 'Deleting your account' });
    const start = section.getByRole('button', { name: 'Delete my account' });

    await start.click();
    const question = section.getByRole('group').locator('p');
    await expect(question).toContainText('download your data first');
    await expect(question).toBeFocused();
    await section.getByRole('button', { name: 'Keep my account' }).click();
    await expect(start).toBeFocused();

    await start.click();
    // The clock stands still from here, so the next tap comes "the moment the question appears"
    // however slow the machine is (it flowed on before, and a slow run passed the guard's 700 ms).
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5000);
    await section.getByRole('button', { name: 'Continue' }).click();
    await expect(question).toContainText('This can’t be undone');
    await expect(question).toBeFocused();
    expect(sent).toEqual([]);
    // A tap the moment the question appears is ignored (it would be the end of a double tap).
    const yes = section.getByRole('button', { name: 'Yes, delete everything' });
    await yes.click();
    await expect(yes).toBeEnabled();
    await expect(yes).not.toHaveAttribute('aria-busy');
    expect(sent).toEqual([]);
    // Still ignored just short of the guard (700 ms) …
    await page.clock.runFor(690);
    await yes.click();
    await expect(yes).toBeEnabled();
    expect(sent).toEqual([]);
    // … and counted once it has passed; the clock then runs again for the deletion and sign-out.
    await page.clock.runFor(20);
    await page.clock.resume();
    await yes.click();

    await expect(page).toHaveURL(/\/join$/);
    await expect(page.getByText('Your account and everything in it have been deleted.')).toBeVisible();
    expect(sent).toEqual([{ confirm: 'delete my account' }]);
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_STORAGE_KEY)).toBeNull();
  });

  test('offline, the deletion waits for a connection and says so', async ({ page, context }) => {
    await signInUntilLeaving(page);
    await routeMe(page);
    const sent: unknown[] = [];
    await page.route(`${BACKEND}/functions/v1/delete-account`, async (route) => {
      sent.push(route.request().postDataJSON());
      await json(200, { deleted: true })(route);
    });
    await page.goto('/me');
    const section = page.getByRole('region', { name: 'Deleting your account' });
    const start = section.getByRole('button', { name: 'Delete my account' });
    await expect(start).toBeEnabled();
    await context.setOffline(true);
    await expect(start).toBeDisabled();
    await expect(start).toHaveAccessibleDescription('You’re offline. Connect to delete your account.');
    await context.setOffline(false);
    await expect(start).toBeEnabled();
    await expect(section.getByText('You’re offline. Connect to delete your account.')).toHaveCount(0);

    // Offline at the last question: it can still be kept, but not answered until back online.
    await start.click();
    await section.getByRole('button', { name: 'Continue' }).click();
    await context.setOffline(true);
    const confirm = section.getByRole('button', { name: 'Yes, delete everything' });
    await expect(confirm).toBeDisabled();
    await expect(section.getByRole('button', { name: 'Keep my account' })).toBeEnabled();
    expect(sent).toEqual([]);
    await context.setOffline(false);
    await expect(confirm).toBeEnabled();
  });

  test('signing out keeps this device’s language and theme for sign-in', async ({ page }) => {
    await signInUntilLeaving(page);
    const { server } = await routeMe(page);
    server.profile.locale = 'es';
    server.settings.theme = 'dark';
    await page.route(`${BACKEND}/auth/v1/logout*`, (route) => route.fulfill({ status: 204, body: '' }));
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Yo' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/join$/);
    // Sign-in's first step differs by device (iPhone: add to Home Screen first); its language doesn't.
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_STORAGE_KEY)).toBeNull();
  });

  test('deleting the account keeps this device’s language and theme for sign-in', async ({ page }) => {
    await signInUntilLeaving(page);
    const { server } = await routeMe(page);
    server.profile.locale = 'es';
    server.settings.theme = 'dark';
    await page.route(`${BACKEND}/functions/v1/delete-account`, json(200, { deleted: true }));
    await page.clock.install();
    await page.goto('/me');
    const section = page.getByRole('region', { name: 'Eliminar tu cuenta' });
    await section.getByRole('button', { name: 'Eliminar mi cuenta' }).click();
    await section.getByRole('button', { name: 'Continuar' }).click();
    // Past the guard against a double tap (700 ms).
    await page.clock.runFor(800);
    await section.getByRole('button', { name: 'Sí, eliminar todo' }).click();
    await expect(page).toHaveURL(/\/join$/);
    await expect(page.getByText('Tu cuenta y todo su contenido se han eliminado.')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('when it cannot be done, the client stays signed in and is told to try again', async ({ page }) => {
    await signInUntilLeaving(page);
    await routeMe(page);
    await page.route(`${BACKEND}/functions/v1/delete-account`, json(500, { error: 'try_again' }));
    // Asked afterwards whether the account is still there: it is.
    await page.route(`${BACKEND}/auth/v1/user`, json(200, { id: 'me', aud: 'authenticated' }));
    await page.clock.install();
    await page.goto('/me');
    const section = page.getByRole('region', { name: 'Deleting your account' });
    await section.getByRole('button', { name: 'Delete my account' }).click();
    await section.getByRole('button', { name: 'Continue' }).click();
    await page.clock.runFor(800);
    await section.getByRole('button', { name: 'Yes, delete everything' }).click();
    const message = section.getByRole('status');
    await expect(message).toHaveText('Your account wasn’t deleted. Try again in a moment.');
    await expect(message).toBeFocused();
    await expect(page).toHaveURL(/\/me$/);
    await expect(section.getByRole('button', { name: 'Yes, delete everything' })).toBeEnabled();
  });

  test('a double tap on Continue never answers the last question', async ({ page }) => {
    await signInUntilLeaving(page);
    await routeMe(page);
    const sent: unknown[] = [];
    await page.route(`${BACKEND}/functions/v1/delete-account`, async (route) => {
      sent.push(route.request().postDataJSON());
      await json(200, { deleted: true })(route);
    });
    await page.goto('/me');
    const section = page.getByRole('region', { name: 'Deleting your account' });
    await section.getByRole('button', { name: 'Delete my account' }).click();
    // The second tap lands on Keep (side by side) or on nothing that answers (stacked on a phone).
    await section.getByRole('button', { name: 'Continue' }).dblclick();
    await page.waitForTimeout(1000);
    expect(sent).toEqual([]);
    await expect(page).toHaveURL(/\/me$/);
  });

  test('a link to sign-in never claims an account was deleted', async ({ page }) => {
    await page.goto('/join?deleted=1');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('have been deleted')).toHaveCount(0);
  });
});

test.describe('Me: help', () => {
  test('@core Watch how the app works opens the guide film', async ({ page }) => {
    await signIn(page);
    await routeMe(page);
    await page.goto('/me');
    const help = page.getByRole('region', { name: 'Help' });
    await help.getByRole('link', { name: 'Watch how the app works' }).click();
    await expect(page).toHaveURL(/\/guide$/);
    await expect(page.getByRole('heading', { level: 1, name: 'How the app works' })).toBeVisible();
    await expect(page.locator('video.film-video')).toHaveAttribute('src', '/films/client-guide-en.mp4');
    // Arrived from Me, Back returns to Me.
    await expect(page.getByRole('link', { name: 'Open the app' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByRole('region', { name: 'Help' })).toBeVisible();
  });
});
