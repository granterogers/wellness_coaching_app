import { expect, test, type Page, type Route } from '@playwright/test';
import { noSeriousAxeViolations } from './coach';
import { BACKEND, blockBackend, routeTodayReads, signIn, TEST_USER_ID } from './session';
import { ENDPOINT, fakePush } from './push-fake';

const answer = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface Sent {
  profile: unknown[];
  consents: { kind: string; granted: boolean; policy_version: string }[];
  screenings: Record<string, unknown>[];
}

/**
 * A new client's back end: the profile from the invite, no consent and no screening yet. Writes
 * are recorded and reflected in later reads, as the database would.
 */
async function newClient(
  page: Page,
  { consents = [] as { kind: string; granted: boolean }[], screened = false } = {},
): Promise<Sent> {
  const sent: Sent = { profile: [], consents: [], screenings: [] };
  const profile = { full_name: 'Ana López', locale: 'en', timezone: 'Europe/London', reminder_time: null };
  await blockBackend(page);
  await routeTodayReads(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, async (route) => {
    if (route.request().method() === 'PATCH') {
      const change = route.request().postDataJSON() as Record<string, unknown>;
      sent.profile.push(change);
      Object.assign(profile, change);
      return answer(200, [{ id: TEST_USER_ID }])(route);
    }
    return answer(200, profile)(route);
  });
  const current = consents.map((c) => ({
    ...c,
    policy_version: '2026-12',
    granted_at: c.granted ? '2026-12-16T09:00:00Z' : null,
    withdrawn_at: c.granted ? null : '2026-12-16T09:00:00Z',
  }));
  await page.route(`${BACKEND}/rest/v1/current_consents*`, (route) => answer(200, current)(route));
  // Me's calendar section (no feed), so Me settles as it would against a real back end.
  await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, answer(200, null));
  await page.route(`${BACKEND}/rest/v1/consents*`, async (route) => {
    const row = route.request().postDataJSON() as Sent['consents'][number];
    sent.consents.push(row);
    current.splice(0, current.length, ...current.filter((c) => c.kind !== row.kind), {
      ...row,
      granted_at: null,
      withdrawn_at: null,
    });
    return route.fulfill({ status: 201 });
  });
  await page.route(`${BACKEND}/rest/v1/screenings*`, async (route) => {
    if (route.request().method() === 'POST') {
      sent.screenings.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ status: 201 });
    }
    return answer(200, screened || sent.screenings.length > 0 ? [{ id: 1 }] : [])(route);
  });
  return sent;
}

/** The query cache this device saved (IndexedDB, written a moment after each change). */
const savedCache = (page: Page) =>
  page.evaluate(
    (id) =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open('keyval-store');
        open.onsuccess = () => {
          const get = open.result.transaction('keyval').objectStore('keyval').get(`grw-query-cache:${id}`);
          get.onsuccess = () => {
            resolve(typeof get.result === 'string' ? get.result : '');
          };
          get.onerror = () => {
            resolve('');
          };
        };
        open.onerror = () => {
          resolve('');
        };
      }),
    TEST_USER_ID,
  );

const onboardedFlag = (page: Page) =>
  page.evaluate((id) => localStorage.getItem(`grw-onboarded:${id}`), TEST_USER_ID);

test.describe('Onboarding @core', () => {
  test('a new client is welcomed, answers each step and lands on Today', async ({ page }) => {
    const sent = await newClient(page);
    await signIn(page, { onboarded: false });
    await page.goto('/today');

    await expect(page).toHaveURL(/\/welcome$/);
    const hello = page.getByRole('heading', { level: 1, name: 'Welcome, Ana López' });
    await expect(hello).toBeFocused();
    await expect(page.getByRole('img', { name: 'Your coach' })).toBeVisible();
    await page.getByRole('button', { name: 'Let’s begin' }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'A little about you' })).toBeFocused();
    await page.getByRole('textbox', { name: 'Your name' }).fill('Ana');
    await page.getByLabel('Daily reminder').fill('07:30');
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Your health information' })).toBeFocused();
    const health = page.getByRole('checkbox', { name: /using my health information/ });
    const voice = page.getByRole('checkbox', { name: /voice notes/ });
    await expect(health).not.toBeChecked();
    await expect(voice).toBeDisabled();
    await health.check();
    await voice.check();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Before you start' })).toBeFocused();
    await expect(page.getByText('This is coaching, not medical treatment.')).toBeVisible();
    await page.getByRole('button', { name: 'I understand' }).click();
    await expect(page.getByText('Answer each question to carry on.')).toBeVisible();
    expect(sent.screenings).toEqual([]);
    const ask = (q: RegExp) => page.getByRole('group', { name: q });
    await ask(/injury/)
      .getByText('Yes', { exact: true })
      .click();
    await ask(/health condition/)
      .getByText('No', { exact: true })
      .click();
    await ask(/pregnant/)
      .getByText('No', { exact: true })
      .click();
    await page.getByRole('textbox', { name: /Anything else/ }).fill('Left knee, after running');
    await page.getByRole('button', { name: 'I understand' }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: 'Add the app to your Home Screen' }),
    ).toBeFocused();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByRole('navigation')).toBeVisible();
    expect(sent.profile).toEqual([{ full_name: 'Ana', reminder_time: '07:30' }]);
    expect(sent.consents.map((c) => [c.kind, c.granted, c.policy_version])).toEqual([
      ['health_data', true, '2026-12'],
      ['voice_notes', true, '2026-12'],
    ]);
    expect(sent.screenings).toEqual([
      expect.objectContaining({
        client_id: TEST_USER_ID,
        has_injury: true,
        has_condition: false,
        is_pregnant: false,
        details: 'Left knee, after running',
        policy_version: '2026-12',
      }),
    ]);
    expect(await onboardedFlag(page)).toBe('1');
    // Back to Today next time, with no detour.
    await page.goto('/welcome');
    await expect(page).toHaveURL(/\/today$/);
  });

  test('declining health consent records it, asks no health questions, and still lands on Today', async ({
    page,
  }) => {
    const sent = await newClient(page);
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    await page.getByRole('button', { name: 'Let’s begin' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Without this you can look around')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Before you start' })).toBeVisible();
    await expect(page.getByRole('group', { name: /injury/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'I understand' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/today$/);
    // Only the suggested reminder time, kept as it was offered.
    expect(sent.profile).toEqual([{ reminder_time: '08:00' }]);
    expect(sent.consents.map((c) => [c.kind, c.granted])).toEqual([['health_data', false]]);
    expect(sent.screenings).toEqual([]);
  });

  test('a client who agreed but closed the app before the screening picks up there', async ({ page }) => {
    await newClient(page, { consents: [{ kind: 'health_data', granted: true }] });
    await signIn(page, { onboarded: false });
    await page.goto('/today');
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Before you start' })).toBeVisible();
    await expect(page.getByRole('group', { name: /injury/ })).toBeVisible();
  });

  test('a client already onboarded (on another device) stays on Today, and this device remembers', async ({
    page,
  }) => {
    await newClient(page, { consents: [{ kind: 'health_data', granted: true }], screened: true });
    await signIn(page, { onboarded: false });
    await page.goto('/today');
    await expect(page.getByRole('navigation')).toBeVisible();
    await expect.poll(() => onboardedFlag(page)).toBe('1');
    await expect(page).toHaveURL(/\/today$/);
  });

  test('a name is needed, and a save that fails says so and stays on the step', async ({ page }) => {
    const sent = await newClient(page);
    await page.route(`${BACKEND}/rest/v1/profiles*`, async (route) => {
      if (route.request().method() === 'PATCH') return route.abort('internetdisconnected');
      return answer(200, {
        full_name: 'Ana López',
        locale: 'en',
        timezone: 'Europe/London',
        reminder_time: null,
      })(route);
    });
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    await page.getByRole('button', { name: 'Let’s begin' }).click();
    const name = page.getByRole('textbox', { name: 'Your name' });
    await name.fill('  ');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Add your name to carry on.')).toBeVisible();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await name.fill('Ana');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('status')).toHaveText(
      'That didn’t save. Check your connection and try again.',
    );
    await expect(page.getByRole('heading', { level: 1, name: 'A little about you' })).toBeVisible();
    expect(sent.consents).toEqual([]);
  });
});

test.describe('Onboarding’s messages', () => {
  test('the missing-name message follows a switch of language', async ({ page }) => {
    await newClient(page);
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    await page.getByRole('button', { name: 'Let’s begin' }).click();
    await page.getByRole('textbox', { name: 'Your name' }).fill('');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Add your name to carry on.')).toBeVisible();
    await page.getByRole('group', { name: 'Language' }).getByText('Español').click();
    await expect(page.getByText('Escribe tu nombre para continuar.')).toBeVisible();
    await expect(page.getByText('Add your name to carry on.')).toHaveCount(0);
  });

  test('“answer each question” goes once every question has an answer', async ({ page }) => {
    await newClient(page, { consents: [{ kind: 'health_data', granted: true }] });
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    await expect(page.getByRole('heading', { level: 1, name: 'Before you start' })).toBeVisible();
    await page.getByRole('button', { name: 'I understand' }).click();
    const ask = page.getByText('Answer each question to carry on.');
    await expect(ask).toBeVisible();
    for (const q of [/injury/, /health condition/]) {
      await page.getByRole('group', { name: q }).getByText('No', { exact: true }).click();
      await expect(ask).toBeVisible();
    }
    await page
      .getByRole('group', { name: /pregnant/ })
      .getByText('No', { exact: true })
      .click();
    await expect(ask).toHaveCount(0);
  });
});

test.describe('Onboarding never traps a client @core', () => {
  async function answerScreening(page: Page) {
    await page
      .getByRole('group', { name: /injury/ })
      .getByText('No', { exact: true })
      .click();
    await page
      .getByRole('group', { name: /health condition/ })
      .getByText('No', { exact: true })
      .click();
    await page
      .getByRole('group', { name: /pregnant/ })
      .getByText('No', { exact: true })
      .click();
    await page.getByRole('button', { name: 'I understand' }).click();
  }

  test('a screening the server refuses offers "Not now", which opens the app until next time', async ({
    page,
  }) => {
    await newClient(page, { consents: [{ kind: 'health_data', granted: true }] });
    await page.route(`${BACKEND}/rest/v1/screenings*`, (route) =>
      route.request().method() === 'POST'
        ? answer(403, { code: '42501', message: 'denied' })(route)
        : answer(200, [])(route),
    );
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    // Skipping the screening is offered only once a save hasn't landed.
    await expect(page.getByRole('heading', { level: 1, name: 'Before you start' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Not now' })).toHaveCount(0);
    await answerScreening(page);
    await expect(page.getByRole('status')).toHaveText('That couldn’t be saved. Try again in a moment.');
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page).toHaveURL(/\/today$/);
    await page.getByRole('link', { name: 'Me' }).click();
    await expect(page).toHaveURL(/\/me$/);
    // Not remembered for good: it comes up again the next time the app opens.
    expect(await onboardedFlag(page)).toBeNull();
  });

  test('a client who declined opens the app, and after agreeing in Me is asked the screening next time', async ({
    page,
  }) => {
    await newClient(page, { consents: [{ kind: 'health_data', granted: false }] });
    await signIn(page, { onboarded: false });
    await page.goto('/today');
    await expect(page.getByRole('navigation')).toBeVisible();
    await page.getByRole('link', { name: 'Me' }).click();
    const health = page.getByRole('listitem', { name: 'Your practice and how it felt' });
    await health.getByRole('button', { name: 'Give consent' }).click();
    await expect(health).toContainText('Given on');
    // Nothing remembered while the screening is outstanding, so the next open asks for it.
    expect(await onboardedFlag(page)).toBeNull();
    // The app is closed once the change is saved on the device, as when it's opened again later.
    await expect.poll(() => savedCache(page)).toMatch(/"kind":"health_data","granted":true/);
    await page.reload();
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Before you start' })).toBeVisible();
  });

  test('a save the server refuses on the first steps offers "Not now" too', async ({ page }) => {
    await newClient(page);
    await page.route(`${BACKEND}/rest/v1/profiles*`, (route) =>
      route.request().method() === 'PATCH'
        ? answer(403, { code: '42501', message: 'denied' })(route)
        : answer(200, { full_name: 'Ana', locale: 'en', timezone: 'Europe/London', reminder_time: null })(
            route,
          ),
    );
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    await page.getByRole('button', { name: 'Let’s begin' }).click();
    await expect(page.getByRole('button', { name: 'Not now' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page).toHaveURL(/\/today$/);
  });

  test('a screening that landed elsewhere first (the save is refused as a copy) counts as done', async ({
    page,
  }) => {
    let saved = false;
    await newClient(page, { consents: [{ kind: 'health_data', granted: true }] });
    await page.route(`${BACKEND}/rest/v1/screenings*`, (route) => {
      if (route.request().method() === 'POST') {
        saved = true;
        return answer(409, { code: 'PT409', message: 'a newer version exists' })(route);
      }
      return answer(200, saved ? [{ id: 7 }] : [])(route);
    });
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    await answerScreening(page);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Add the app to your Home Screen' }),
    ).toBeVisible();
  });

  test('each step passes an accessibility scan', async ({ page }) => {
    // Scan settled screens, not the step's 180 ms fade-in.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await newClient(page);
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await noSeriousAxeViolations(page);
    await page.getByRole('button', { name: 'Let’s begin' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'A little about you' })).toBeVisible();
    await noSeriousAxeViolations(page);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your health information' })).toBeVisible();
    await page.getByRole('checkbox', { name: /using my health information/ }).check();
    await noSeriousAxeViolations(page);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Before you start' })).toBeVisible();
    await noSeriousAxeViolations(page);
  });
});

test.describe('Onboarding in the installed app', () => {
  test('ends by asking about reminders, which asks the browser on the tap', async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q: string) =>
        q === '(display-mode: standalone)'
          ? ({
              matches: true,
              media: q,
              onchange: null,
              addEventListener: () => undefined,
              removeEventListener: () => undefined,
              dispatchEvent: () => false,
            } as unknown as MediaQueryList)
          : real(q);
      const asked: string[] = [];
      Object.assign(window, { __asked: asked });
      Object.defineProperty(window, 'Notification', {
        value: {
          permission: 'default',
          requestPermission: () => {
            asked.push('notifications');
            return Promise.resolve('granted');
          },
        },
      });
    });
    await newClient(page, { consents: [{ kind: 'health_data', granted: true }] });
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    await page
      .getByRole('group', { name: /injury/ })
      .getByText('No', { exact: true })
      .click();
    await page
      .getByRole('group', { name: /health condition/ })
      .getByText('No', { exact: true })
      .click();
    await page
      .getByRole('group', { name: /pregnant/ })
      .getByText('No', { exact: true })
      .click();
    await page.getByRole('button', { name: 'I understand' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Gentle reminders' })).toBeFocused();
    await page.getByRole('button', { name: 'Turn on gentle reminders' }).click();
    await expect(page).toHaveURL(/\/today$/);
    expect(await page.evaluate(() => (window as unknown as { __asked: string[] }).__asked)).toEqual([
      'notifications',
    ]);
  });
});

test.describe('Onboarding in the installed app, with web push', () => {
  test.use({ serviceWorkers: 'block' });

  test('turning on reminders subscribes this browser and saves it for the client', async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q: string) =>
        q === '(display-mode: standalone)'
          ? ({
              matches: true,
              media: q,
              onchange: null,
              addEventListener: () => undefined,
              removeEventListener: () => undefined,
              dispatchEvent: () => false,
            } as unknown as MediaQueryList)
          : real(q);
    });
    const done = await fakePush(page);
    await newClient(page, { consents: [{ kind: 'health_data', granted: true }] });
    const saves: unknown[] = [];
    await page.route(`${BACKEND}/rest/v1/rpc/save_push_subscription`, async (route) => {
      saves.push(route.request().postDataJSON());
      await route.fulfill({ status: 204, body: '' });
    });
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    for (const name of [/injury/, /health condition/, /pregnant/])
      await page.getByRole('group', { name }).getByText('No', { exact: true }).click();
    await page.getByRole('button', { name: 'I understand' }).click();
    await page.getByRole('button', { name: 'Turn on gentle reminders' }).click();
    await expect(page).toHaveURL(/\/today$/);
    expect(done).toEqual(['asked', 'subscribed true 65']);
    expect(saves).toEqual([expect.objectContaining({ endpoint: ENDPOINT })]);
    expect(await page.evaluate(() => localStorage.getItem('grw-push-owner'))).toBe(TEST_USER_ID);
  });
});

test.describe('Onboarding’s install step', () => {
  const INSTALL = 'Add the app to your Home Screen';
  const INSTALLED = 'The app is on your device';

  /** Goes through the first steps (consent declined) to the install step. */
  async function toInstall(page: Page, before?: () => Promise<void>) {
    await newClient(page);
    await signIn(page, { onboarded: false });
    await page.goto('/welcome');
    await page.getByRole('button', { name: 'Let’s begin' }).click();
    // An offer that arrives early (as Chrome's usually does) is kept for the install step.
    await before?.();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'I understand' }).click();
    await expect(page.getByRole('heading', { level: 1, name: INSTALL })).toBeFocused();
  }

  /** The browser's own install offer, as Chrome sends it, answered with `outcome`. */
  async function offer(page: Page, outcome: 'accepted' | 'dismissed') {
    return page.evaluate((answer) => {
      const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: string }>;
      };
      const w = window as Window & { prompted?: number };
      w.prompted = 0;
      event.prompt = () => {
        w.prompted = (w.prompted ?? 0) + 1;
        return Promise.resolve();
      };
      event.userChoice = new Promise((resolve) =>
        setTimeout(() => {
          resolve({ outcome: answer });
        }, 100),
      );
      window.dispatchEvent(event);
      // The app keeps the browser's own bar away while onboarding can use the offer.
      return event.defaultPrevented;
    }, outcome);
  }
  const prompted = (page: Page) => page.evaluate(() => (window as Window & { prompted?: number }).prompted);

  test('without the browser’s offer it says how, and Continue carries on', async ({ page }) => {
    await toInstall(page);
    // An iPhone shows Safari's steps; any other browser, its menu.
    await expect(page.getByText(/choose “Install app” or “Add to Home screen”|Tap Share/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Install the app' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Not now' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/today$/);
  });

  test('an offer that came before the step: Install the app shows the dialog, says so and moves on', async ({
    page,
  }) => {
    await toInstall(page, async () => {
      expect(await offer(page, 'accepted')).toBe(true);
    });
    await page.getByRole('button', { name: 'Install the app' }).click();
    // The new heading takes the focus, so a screen reader says it.
    await expect(page.getByRole('heading', { level: 1, name: INSTALLED })).toBeFocused();
    expect(await prompted(page)).toBe(1);
    await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
    // It carries on by itself.
    await expect(page).toHaveURL(/\/today$/, { timeout: 10_000 });
  });

  test('with the offer, Not now carries on', async ({ page }) => {
    await toInstall(page);
    expect(await offer(page, 'accepted')).toBe(true);
    await expect(page.getByRole('button', { name: 'Install the app' })).toBeVisible();
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page).toHaveURL(/\/today$/);
    expect(await prompted(page)).toBe(0);
  });

  test('a dismissed dialog stays on the step, keeps the focus, and still lets the client on', async ({
    page,
  }) => {
    await toInstall(page);
    await offer(page, 'dismissed');
    const install = page.getByRole('button', { name: 'Install the app' });
    await install.focus();
    await page.keyboard.press('Enter');
    // The offer is used once: the step falls back to saying how.
    await expect(install).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: INSTALL })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/today$/);
  });

  test('installed from the browser’s own menu, the step notices, says so and moves on', async ({ page }) => {
    await toInstall(page);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(page.getByRole('heading', { level: 1, name: INSTALLED })).toBeFocused();
    await expect(page).toHaveURL(/\/today$/, { timeout: 10_000 });
  });

  test('once onboarded here, the browser offers to install its own way', async ({ page }) => {
    await signIn(page);
    await routeTodayReads(page);
    await page.goto('/today');
    await expect(page.getByRole('navigation')).toBeVisible();
    expect(await offer(page, 'accepted')).toBe(false);
  });
});
