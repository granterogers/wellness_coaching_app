import { expect, test, type Page, type Route } from '@playwright/test';
import { ENDPOINT, fakePush, pushLog } from './push-fake';
import { BACKEND, blockBackend, signIn } from './session';

// Reminders on this device (brief §9): Me says where push stands here and turns it on or off,
// saving or forgetting this browser through the RPCs; signing out forgets it; the service worker
// shows a push and opens the app on a tap. The browser's push machinery is faked (no push service
// in a test), except in the service worker test, where Chromium delivers a real push event.

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Routes Me's reads and the two push RPCs; `failSave` answers the save with an error. */
async function routeMe(
  page: Page,
  {
    failSave = false,
    locale = 'en',
    failSaves = failSave ? Infinity : 0,
    remindersEnabled = true,
    failForget = false,
    refuseSave = false,
  }: {
    failSave?: boolean;
    locale?: string;
    failSaves?: number;
    remindersEnabled?: boolean;
    failForget?: boolean;
    /** The server refuses the address (a push service it doesn't know: 23514). */
    refuseSave?: boolean;
  } = {},
) {
  const rpcs: { name: string; body: Record<string, unknown>; auth: string | undefined }[] = [];
  await blockBackend(page);
  await page.route(
    `${BACKEND}/rest/v1/profiles*`,
    json(200, { full_name: 'Ana López', locale, timezone: 'Europe/London', reminder_time: '08:00:00' }),
  );
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json(200, { reminders_enabled: remindersEnabled, theme: 'system' }),
  );
  await page.route(`${BACKEND}/rest/v1/current_consents*`, json(200, []));
  // Me's calendar section (no feed), so Me settles as it would against a real back end.
  await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, json(200, null));
  for (const name of ['save_push_subscription', 'forget_push_subscription'])
    await page.route(`${BACKEND}/rest/v1/rpc/${name}`, async (route) => {
      rpcs.push({
        name,
        body: route.request().postDataJSON() as Record<string, unknown>,
        auth: route.request().headers().authorization,
      });
      if (name === 'save_push_subscription' && refuseSave)
        return json(400, { code: '23514', message: 'violates check constraint' })(route);
      if (name === 'save_push_subscription' && failSaves-- > 0)
        return json(503, { message: 'unavailable' })(route);
      if (name === 'forget_push_subscription' && failForget)
        return json(503, { message: 'unavailable' })(route);
      await route.fulfill({ status: 204, body: '' });
    });
  await page.route(`${BACKEND}/auth/v1/logout*`, (route) => route.fulfill({ status: 204, body: '' }));
  return rpcs;
}

const device = (page: Page) => page.getByRole('group', { name: 'Reminders on this device' });

test.describe('reminders on this device', () => {
  test.use({ serviceWorkers: 'block' });

  test('turned on with a tap: the browser asks, subscribes and the server saves it', async ({ page }) => {
    await fakePush(page);
    const rpcs = await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect(device(page)).toContainText('Off for now.');
    await device(page).getByRole('button', { name: 'Turn on' }).click();
    await expect(device(page)).toContainText('On. Reminders will come here.');
    expect(await pushLog(page)).toEqual(['asked', 'subscribed true 65']);
    expect(rpcs).toHaveLength(1);
    expect(rpcs[0]?.name).toBe('save_push_subscription');
    expect(rpcs[0]?.body).toMatchObject({
      endpoint: ENDPOINT,
      // 65 bytes of 4 and 16 bytes of 7, base64url without padding.
      p256dh: `${'BAQE'.repeat(21)}BAQ`,
      auth_secret: `${'BwcH'.repeat(5)}Bw`,
    });
    // Nothing about the browser beyond its push address and keys.
    expect(Object.keys(rpcs[0]?.body ?? {}).sort()).toEqual(['auth_secret', 'endpoint', 'p256dh']);
  });

  test('turned off: the server forgets this browser, then the browser drops it', async ({ page }) => {
    await fakePush(page, { permission: 'granted', subscribed: true });
    const rpcs = await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect(device(page)).toContainText('On. Reminders will come here.');
    // Opening the app saved it once (renewed keys, or another account had it).
    await expect.poll(() => rpcs.filter((r) => r.name === 'save_push_subscription').length).toBe(1);
    await device(page).getByRole('button', { name: 'Turn off' }).click();
    await expect(device(page)).toContainText('Off for now.');
    await expect(page.getByRole('status').first()).toHaveText('Reminders are off for this device.');
    expect(rpcs.filter((r) => r.name === 'forget_push_subscription').map((r) => r.body)).toEqual([
      { endpoint: ENDPOINT },
    ]);
    expect(await pushLog(page)).toEqual(['unsubscribed']);
  });

  test('a subscription the browser renewed while the app is open is saved again at once', async ({
    page,
  }) => {
    await fakePush(page, { permission: 'granted', subscribed: true });
    const rpcs = await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    const saves = () => rpcs.filter((r) => r.name === 'save_push_subscription').length;
    await expect.poll(saves).toBe(1);
    // Another message from the service worker changes nothing.
    await page.evaluate(() => {
      navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'gr:other' } }));
    });
    await page.waitForLoadState('networkidle');
    expect(saves()).toBe(1);
    // The browser renewed it with a new address, and the service worker says so (pushsubscriptionchange).
    await page.evaluate((old) => {
      (window as unknown as { __pushRenew: (at: string) => void }).__pushRenew(`${old}-renewed`);
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', { data: { type: 'gr:push-renewed', old } }),
      );
    }, ENDPOINT);
    await expect.poll(saves).toBe(2);
    expect(rpcs.filter((r) => r.name === 'save_push_subscription').map((r) => r.body.endpoint)).toEqual([
      ENDPOINT,
      `${ENDPOINT}-renewed`,
    ]);
    // The old address is forgotten once the new one is saved, so it doesn't hold a place.
    await expect
      .poll(() => rpcs.filter((r) => r.name === 'forget_push_subscription').map((r) => r.body))
      .toEqual([{ endpoint: ENDPOINT }]);
    await expect(device(page)).toContainText('On. Reminders will come here.');
  });

  test('a renewal that arrives while the first save is still going is saved too', async ({ page }) => {
    await fakePush(page, { permission: 'granted', subscribed: true });
    const rpcs = await routeMe(page);
    // Hold the first save until the renewal has arrived.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let first = true;
    await page.route('**/rest/v1/rpc/save_push_subscription', async (route) => {
      if (first) {
        first = false;
        reached();
        await held;
      }
      await route.fallback();
    });
    await signIn(page);
    await page.goto('/me');
    // The first save (of the old address) is on its way when the renewal arrives.
    await holding;
    await page.evaluate((old) => {
      (window as unknown as { __pushRenew: (at: string) => void }).__pushRenew(`${old}-renewed`);
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', { data: { type: 'gr:push-renewed', old } }),
      );
    }, ENDPOINT);
    release();
    await expect
      .poll(() => rpcs.filter((r) => r.name === 'save_push_subscription').map((r) => r.body.endpoint))
      .toEqual([ENDPOINT, `${ENDPOINT}-renewed`]);
  });

  test('a subscription the browser dropped is made again for the person who turned it on', async ({
    page,
  }) => {
    await fakePush(page, { permission: 'granted', subscribed: true });
    const rpcs = await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    const saves = () => rpcs.filter((r) => r.name === 'save_push_subscription').length;
    await expect.poll(saves).toBe(1);
    // Dropped, and the service worker couldn't replace it: its message still reaches the window.
    await page.evaluate(() => {
      (window as unknown as { __pushDrop: () => void }).__pushDrop();
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', { data: { type: 'gr:push-renewed', old: null } }),
      );
    });
    await expect.poll(saves).toBe(2);
    // Permission was already given, so nothing asks.
    expect(await pushLog(page)).toEqual([expect.stringMatching(/^subscribed true 65$/)]);
    await expect(device(page)).toContainText('On. Reminders will come here.');
  });

  test('opening the app after the push key changed subscribes afresh with the new key', async ({ page }) => {
    await fakePush(page, { permission: 'granted', subscribed: true, oldKey: true });
    const rpcs = await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect.poll(() => rpcs.filter((r) => r.name === 'save_push_subscription').length).toBe(1);
    expect(await pushLog(page)).toEqual(['unsubscribed', 'subscribed true 65']);
    await expect(device(page)).toContainText('On. Reminders will come here.');
    // The old address is forgotten first (it would hold one of the ten places), then the new one saved.
    expect(rpcs.map((r) => [r.name, r.body.endpoint])).toEqual([
      ['forget_push_subscription', `${ENDPOINT}-old`],
      ['save_push_subscription', ENDPOINT],
    ]);
  });

  test('a permission prompt left open doesn’t hold up signing out', async ({ page }) => {
    await fakePush(page, { answer: 'pending' });
    await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await device(page).getByRole('button', { name: 'Turn on' }).click();
    await expect.poll(() => pushLog(page)).toEqual(['asked']);
    // signIn's init script signs the next page in again, so catch the navigation itself.
    await Promise.all([page.waitForURL(/\/join/), page.getByRole('button', { name: 'Sign out' }).click()]);
  });

  test('a save that fails says so and leaves nothing half done', async ({ page }) => {
    await fakePush(page);
    await routeMe(page, { failSave: true });
    await signIn(page);
    await page.goto('/me');
    await device(page).getByRole('button', { name: 'Turn on' }).click();
    await expect(page.getByRole('status').first()).toHaveText(
      'Couldn’t turn on reminders just now. Try again in a moment.',
    );
    await expect(device(page)).toContainText('Off for now.');
    expect(await pushLog(page)).toEqual(['asked', 'subscribed true 65', 'unsubscribed']);
  });

  test('a try that works after one that failed leaves no failure behind', async ({ page }) => {
    await fakePush(page);
    await routeMe(page, { failSaves: 1 });
    await signIn(page);
    await page.goto('/me');
    const status = page.getByRole('status').first();
    await device(page).getByRole('button', { name: 'Turn on' }).click();
    await expect(status).toHaveText('Couldn’t turn on reminders just now. Try again in a moment.');
    await device(page).getByRole('button', { name: 'Turn on' }).click();
    await expect(status).toHaveText('Reminders are on for this device.');
    await expect(device(page)).toContainText('On. Reminders will come here.');
  });

  test('on here while Gentle reminders is off says none will come', async ({ page }) => {
    await fakePush(page, { permission: 'granted', subscribed: true });
    await routeMe(page, { remindersEnabled: false });
    await signIn(page);
    await page.goto('/me');
    await expect(device(page)).toContainText(
      'On here, but Gentle reminders is off above, so none will come.',
    );
    await expect(device(page).getByRole('button', { name: 'Turn off' })).toBeVisible();
  });

  test('says no to the browser: blocked, with where to change it', async ({ page }) => {
    await fakePush(page, { answer: 'denied' });
    await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await device(page).getByRole('button', { name: 'Turn on' }).click();
    await expect(device(page)).toContainText('Notifications are blocked for this app.');
    await expect(device(page).getByRole('button')).toHaveCount(0);
  });

  test('a refusal is said once, in the row, which focus moves to', async ({ page }) => {
    await fakePush(page, { answer: 'denied' });
    await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await device(page).getByRole('button', { name: 'Turn on' }).click();
    await expect(device(page)).toContainText('Notifications are blocked for this app.');
    await expect(page.getByText('Notifications are blocked for this app.')).toHaveCount(1);
    await expect(device(page)).toBeFocused();
    await expect(device(page)).toHaveAccessibleDescription(/Notifications are blocked for this app\./);
  });

  test('a browser without web push says so, with nothing to press', async ({ page }) => {
    await fakePush(page, { noPush: true });
    await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect(device(page)).toContainText(
      'This browser can’t show reminders. They still come to any other device where you’ve turned them on.',
    );
    await expect(device(page).getByRole('button')).toHaveCount(0);
  });

  test('signing out forgets this browser, so the next person gets no reminders', async ({ page }) => {
    const done = await fakePush(page, { permission: 'granted', subscribed: true });
    const rpcs = await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect(device(page)).toContainText('On.');
    const token = await page.evaluate(
      () => (JSON.parse(localStorage.getItem('grw-auth') ?? '{}') as { access_token?: string }).access_token,
    );
    // signIn's init script signs the next page in again, so catch the navigation itself.
    await Promise.all([page.waitForURL(/\/join/), page.getByRole('button', { name: 'Sign out' }).click()]);
    // Forgotten while still signed in (with the person's own token, so the server knows whose it
    // is), and dropped by the browser too.
    const forgets = rpcs.filter((r) => r.name === 'forget_push_subscription');
    expect(forgets.map((r) => [r.body, r.auth])).toEqual([[{ endpoint: ENDPOINT }, `Bearer ${token ?? ''}`]]);
    expect(token).toBeTruthy();
    expect(done).toContain('unsubscribed');
  });

  test('a subscription someone else turned on here is dropped, never taken over', async ({ page }) => {
    await fakePush(page, { permission: 'granted', subscribed: true, owner: 'other' });
    const rpcs = await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect(device(page)).toContainText('Off for now.');
    await expect.poll(() => pushLog(page)).toEqual(['unsubscribed']);
    expect(rpcs).toEqual([]);
  });

  test('turning off when the server can’t be told says so and stays on', async ({ page }) => {
    await fakePush(page, { permission: 'granted', subscribed: true });
    await routeMe(page, { failForget: true });
    await signIn(page);
    await page.goto('/me');
    await device(page).getByRole('button', { name: 'Turn off' }).click();
    await expect(page.getByRole('status').first()).toHaveText(
      'Couldn’t turn off reminders just now. Try again in a moment.',
    );
    await expect(device(page)).toContainText('On. Reminders will come here.');
    expect(await pushLog(page)).toEqual([]);
  });

  test('already blocked in the browser: says where to change it, nothing to press', async ({ page }) => {
    await fakePush(page, { permission: 'denied' });
    await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect(device(page)).toContainText('Notifications are blocked for this app.');
    await expect(device(page).getByRole('button')).toHaveCount(0);
  });

  test('a push service the server won’t take says this browser can’t, not “try again”', async ({ page }) => {
    await fakePush(page);
    await routeMe(page, { refuseSave: true });
    await signIn(page);
    await page.goto('/me');
    await device(page).getByRole('button', { name: 'Turn on' }).click();
    await expect(device(page)).toContainText('This browser can’t show reminders.');
    await expect(device(page).getByRole('button')).toHaveCount(0);
    expect(await pushLog(page)).toEqual(['asked', 'subscribed true 65', 'unsubscribed']);
  });

  test('in Spanish', async ({ page }) => {
    await fakePush(page);
    await routeMe(page, { locale: 'es' });
    await signIn(page);
    await page.goto('/me');
    const group = page.getByRole('group', { name: 'Recordatorios en este dispositivo' });
    await expect(group).toContainText('Desactivados por ahora.');
    await expect(group.getByRole('button', { name: 'Activar' })).toBeVisible();
  });
});

test.describe('reminders in an iPhone tab', () => {
  test.use({
    serviceWorkers: 'block',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1',
  });

  test('says to add the app to the Home Screen first', async ({ page }) => {
    await fakePush(page, { standalone: false });
    await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect(device(page)).toContainText(
      'In Safari, tap Share, then Add to Home Screen. Open the app from there and turn them on in Me.',
    );
    await expect(device(page).getByRole('button')).toHaveCount(0);
  });
});

// Tagged @chromium-only: Playwright's WebKit build cannot run service workers (docs/TESTING.md).
// Headless Chromium never grants notifications, so the worker's showNotification is recorded, not shown.
test.describe('the service worker and a push @core @chromium-only', () => {
  test('shows the reminder in the push’s language, opening a page on this site only', async ({
    page,
    context,
  }) => {
    await blockBackend(page);
    await page.goto('/join');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await worker.evaluate(() => {
      const shown: unknown[] = [];
      Object.assign(self, { __shown: shown });
      Object.defineProperty((self as unknown as { registration: object }).registration, 'showNotification', {
        configurable: true,
        value: (title: string, options: NotificationOptions) => {
          shown.push({ title, ...options });
          return Promise.resolve();
        },
      });
    });
    const cdp = await context.newCDPSession(page);
    const registrations: { registrationId: string }[] = [];
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e: { registrations: typeof registrations }) => {
      registrations.push(...e.registrations);
    });
    await cdp.send('ServiceWorker.enable');
    await expect.poll(() => registrations.length).toBeGreaterThan(0);
    const origin = new URL(page.url()).origin;
    const push = async (data: unknown) =>
      cdp.send('ServiceWorker.deliverPushMessage', {
        origin,
        registrationId: registrations[0]?.registrationId ?? '',
        data: typeof data === 'string' ? data : JSON.stringify(data),
      });
    const shown = () => worker.evaluate(() => (self as unknown as { __shown: unknown[] }).__shown);

    await push({
      title: 'Classic title',
      body: 'Classic body',
      url: '/today',
      web_push: 8030,
      notification: {
        title: 'Un momento para ti',
        body: 'Te quedan 2 prácticas hoy.',
        navigate: 'https://evil.example.test/steal',
        lang: 'es',
        tag: 'daily',
      },
    });
    await expect.poll(shown).toHaveLength(1);
    expect((await shown())[0]).toEqual({
      title: 'Un momento para ti',
      body: 'Te quedan 2 prácticas hoy.',
      lang: 'es',
      tag: 'daily',
      icon: '/icon-192.png',
      // Another site in the push is replaced by Today here.
      data: { url: `${origin}/today` },
    });

    // Something unreadable still shows a plain reminder that opens Today.
    await push('not json');
    await expect.poll(shown).toHaveLength(2);
    expect((await shown())[1]).toEqual({
      title: 'GR Wellness',
      body: '',
      icon: '/icon-192.png',
      data: { url: `${origin}/today` },
    });
  });

  test('a tap on a reminder takes the open app to its page, without a reload, and only on this site', async ({
    page,
    context,
  }) => {
    await blockBackend(page);
    await page.goto('/join');
    // Until the worker is activated (not just active), Chromium may start it afresh, losing what
    // the test sets up in it.
    await page.evaluate(async () => {
      const active = (await navigator.serviceWorker.ready).active;
      if (active && active.state !== 'activated')
        await new Promise<void>((resolve) => {
          active.addEventListener('statechange', () => {
            if (active.state === 'activated') resolve();
          });
        });
    });
    await page.evaluate(() => Object.assign(window, { __sameDocument: true }));
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // A click as the browser would send it (the test can't make a real one): the worker's own
    // handler runs, finds this window and asks it to go there. Without a real click the browser
    // won't bring the window forward, so this also covers the window going there regardless.
    const tap = (url: string) =>
      worker.evaluate(async (target) => {
        const event = new Event('notificationclick');
        let work: Promise<unknown> = Promise.resolve();
        Object.defineProperties(event, {
          notification: { value: { close: () => undefined, data: { url: target } } },
          waitUntil: {
            value: (p: Promise<unknown>) => {
              work = p;
            },
          },
        });
        self.dispatchEvent(event);
        await work;
      }, url);
    const origin = new URL(page.url()).origin;
    await tap(`${origin}/join?from=reminder`);
    await expect(page).toHaveURL(/\/join\?from=reminder$/);
    expect(
      await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument),
    ).toBe(true);
    // The worker only ever passes this site's addresses on (sameOriginUrl), and the page checks too.
    await page.evaluate(() => {
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', { data: { type: 'open', url: 'https://evil.example.test/join?x=1' } }),
      );
    });
    // Another site's address becomes Today here (and Today, signed out, is the sign-in page).
    await expect(page).toHaveURL(`${origin}/join`);
  });
});
