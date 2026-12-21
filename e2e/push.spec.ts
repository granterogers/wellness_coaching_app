import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, signIn } from './session';

// Reminders on this device (brief §9): Me says where push stands here and turns it on or off,
// saving or forgetting this browser through the RPCs; signing out forgets it; the service worker
// shows a push and opens the app on a tap. The browser's push machinery is faked (no push service
// in a test), except in the service worker test, where Chromium delivers a real push event.

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/e2e-device';
/** The test builds' public key (package.json build:e2e, ci.yml). */
const VAPID = 'BJcAdNKqtZL1HRPXH_LmMSVlIPrl5h0yHsMNTMWZR_7epw1GXgEOw5PzfcbdlcjIiWZR1ya8YEI1fA6M8-_Av9o';

interface FakeOptions {
  permission?: NotificationPermission;
  /** What the browser answers when asked. */
  answer?: NotificationPermission;
  subscribed?: boolean;
  /** No PushManager: a browser without web push. */
  noPush?: boolean;
  /** Running as the installed app (iPhone's push needs it). */
  standalone?: boolean;
  /** The existing subscription was made with another (rotated) key. */
  oldKey?: boolean;
}

/** Fakes Notification, the service worker registration and its PushManager; records what was done. */
async function fakePush(page: Page, options: FakeOptions = {}) {
  await page.addInitScript(
    ({ permission, answer, subscribed, noPush, standalone, endpoint, oldKey, vapid }) => {
      const log: string[] = [];
      Object.assign(window, { __push: log });
      let state: NotificationPermission = permission;
      Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: {
          get permission() {
            return state;
          },
          requestPermission: () => {
            log.push('asked');
            state = answer;
            return Promise.resolve(answer);
          },
        },
      });
      if (standalone) Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
      if (noPush) {
        Reflect.deleteProperty(window, 'PushManager');
        return;
      }
      if (!('PushManager' in window))
        Object.defineProperty(window, 'PushManager', { configurable: true, value: {} });
      const bytes = (n: number, v: number) => new Uint8Array(n).fill(v).buffer;
      let current: object | null = null;
      const keyBytes = (text: string) =>
        Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer;
      const subscription = (key: ArrayBuffer) => ({
        endpoint,
        options: { userVisibleOnly: true, applicationServerKey: key },
        getKey: (name: string) => (name === 'p256dh' ? bytes(65, 4) : bytes(16, 7)),
        unsubscribe: () => {
          log.push('unsubscribed');
          current = null;
          return Promise.resolve(true);
        },
      });
      if (subscribed) current = subscription(oldKey ? bytes(65, 9) : keyBytes(vapid));
      const registration = {
        active: {},
        pushManager: {
          getSubscription: () => Promise.resolve(current),
          subscribe: (opts: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => {
            log.push(`subscribed ${opts.userVisibleOnly} ${opts.applicationServerKey.byteLength}`);
            current = subscription(opts.applicationServerKey.slice().buffer);
            return Promise.resolve(current);
          },
        },
      };
      Object.defineProperty(navigator.serviceWorker, 'getRegistration', {
        configurable: true,
        value: () => Promise.resolve(registration),
      });
    },
    {
      permission: options.permission ?? 'default',
      answer: options.answer ?? 'granted',
      subscribed: options.subscribed ?? false,
      noPush: options.noPush ?? false,
      standalone: options.standalone ?? true,
      endpoint: ENDPOINT,
      oldKey: options.oldKey ?? false,
      vapid: VAPID,
    },
  );
}

const pushLog = (page: Page) => page.evaluate(() => (window as unknown as { __push: string[] }).__push);

/** Routes Me's reads and the two push RPCs; `failSave` answers the save with an error. */
async function routeMe(
  page: Page,
  {
    failSave = false,
    locale = 'en',
    failSaves = failSave ? Infinity : 0,
    remindersEnabled = true,
  }: { failSave?: boolean; locale?: string; failSaves?: number; remindersEnabled?: boolean } = {},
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
  for (const name of ['save_push_subscription', 'forget_push_subscription'])
    await page.route(`${BACKEND}/rest/v1/rpc/${name}`, async (route) => {
      rpcs.push({
        name,
        body: route.request().postDataJSON() as Record<string, unknown>,
        auth: route.request().headers().authorization,
      });
      if (name === 'save_push_subscription' && failSaves-- > 0)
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

  test('opening the app after the push key changed subscribes afresh with the new key', async ({ page }) => {
    await fakePush(page, { permission: 'granted', subscribed: true, oldKey: true });
    const rpcs = await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect.poll(() => rpcs.filter((r) => r.name === 'save_push_subscription').length).toBe(1);
    expect(await pushLog(page)).toEqual(['unsubscribed', 'subscribed true 65']);
    await expect(device(page)).toContainText('On. Reminders will come here.');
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
    await fakePush(page, { permission: 'granted', subscribed: true });
    const rpcs = await routeMe(page);
    await signIn(page);
    await page.goto('/me');
    await expect(device(page)).toContainText('On.');
    const token = await page.evaluate(
      () => (JSON.parse(localStorage.getItem('grw-auth') ?? '{}') as { access_token?: string }).access_token,
    );
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/join/);
    // Forgotten while still signed in (with the person's own token, so the server knows whose it
    // is), and dropped by the browser too.
    const forgets = rpcs.filter((r) => r.name === 'forget_push_subscription');
    expect(forgets.map((r) => [r.body, r.auth])).toEqual([[{ endpoint: ENDPOINT }, `Bearer ${token ?? ''}`]]);
    expect(token).toBeTruthy();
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
});
