import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BACKEND, blockBackend, signIn } from './session';

// Me's calendar feed (brief §11): turned on, the link shown once with ways to use it; later visits
// get a new link or turn it off. Every call is routed; anything else is refused.

test.use({ serviceWorkers: 'block' });

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const TOKENS = ['A'.repeat(43), 'B'.repeat(43)];
const feed = (token: string) => `${BACKEND}/functions/v1/ics/${token}.ics`;

/** Me's own reads, and the feed's three RPCs, keeping the server's state. */
async function routeFeed(
  page: Page,
  { since = null as string | null, fail = false, failOff = false, locale = 'en' } = {},
) {
  const server = { since, made: 0, calls: [] as string[] };
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, (route) =>
    route.request().method() === 'GET'
      ? json(200, {
          full_name: 'Ana López',
          locale,
          timezone: 'Europe/London',
          reminder_time: null,
        })(route)
      : json(200, [{ id: 'me' }])(route),
  );
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json(200, { reminders_enabled: false, theme: 'system' }),
  );
  await page.route(`${BACKEND}/rest/v1/current_consents*`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, (route) => {
    server.calls.push('my');
    return json(200, server.since)(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/create_my_calendar_feed*`, (route) => {
    server.calls.push('create');
    if (fail) return route.abort('internetdisconnected');
    server.since = '2026-12-22T10:00:00+00:00';
    return json(200, TOKENS[server.made++ % 2])(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/revoke_my_calendar_feed*`, (route) => {
    server.calls.push('revoke');
    if (fail || failOff) return route.abort('internetdisconnected');
    server.since = null;
    return route.fulfill({ status: 204 });
  });
  return server;
}

const section = (page: Page, name = 'Your calendar') => page.getByRole('region', { name });

test.describe('Me: calendar feed @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('turning it on shows the link once, to open in the calendar or copy', async ({ page }) => {
    // The app dates a new link by the device's clock: fix the day it is turned on.
    await page.clock.setSystemTime(new Date('2026-12-22T12:00:00Z'));
    // The clipboard as the page sees it (WebKit grants no clipboard permission to tests).
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: (text: string) => {
            (window as unknown as { copied: string }).copied = text;
            return Promise.resolve();
          },
        },
      });
    });
    const server = await routeFeed(page);
    await page.goto('/me');
    const cal = section(page);
    await expect(cal).toContainText('See your sessions in your own calendar app, kept up to date.');
    await cal.getByRole('button', { name: 'Add to my calendar' }).click();

    const link = cal.getByLabel('Calendar address');
    await expect(link).toHaveValue(feed(TOKENS[0] ?? ''));
    await expect(link).toBeFocused();
    // The whole address shows, without scrolling inside the field.
    expect(await link.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await expect(link).toHaveAccessibleDescription(/Keep this link to yourself/);
    await expect(cal.getByRole('link', { name: 'Open in my calendar' })).toHaveAttribute(
      'href',
      feed(TOKENS[0] ?? '').replace(/^http:/, 'webcal:'),
    );
    await cal.getByRole('button', { name: 'Copy link' }).click();
    await expect(cal.getByRole('status')).toHaveText('Link copied.');
    expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(
      feed(TOKENS[0] ?? ''),
    );
    expect(server.calls.filter((c) => c === 'create')).toHaveLength(1);

    const axe = await new AxeBuilder({ page })
      .include('.me')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Back later: the link isn't shown again (only its hash is kept); a new one can be made.
    await page.reload();
    await expect(cal).toContainText('in your calendar since 22 December 2026.');
    await expect(cal.getByLabel('Calendar address')).toHaveCount(0);
    await cal.getByRole('button', { name: 'Get a new link' }).click();
    // Asked again first: a calendar using the old link stops updating.
    await expect(cal).toContainText('Get a new link? This one will stop working.');
    await cal.getByRole('button', { name: 'Get a new link' }).click();
    await expect(cal.getByLabel('Calendar address')).toHaveValue(feed(TOKENS[1] ?? ''));
  });

  test('turning it off stops the link, and says so', async ({ page }) => {
    const server = await routeFeed(page, { since: '2026-12-01T09:00:00+00:00' });
    await page.goto('/me');
    const cal = section(page);
    await expect(cal).toContainText('in your calendar since 1 December 2026.');
    await cal.getByRole('button', { name: 'Turn off' }).click();
    await expect(cal).toContainText('Turn it off? Your calendar will stop showing your sessions.');
    await cal.getByRole('button', { name: 'Turn off' }).click();
    await expect(cal.getByRole('status')).toHaveText('Your calendar link is off.');
    await expect(cal.getByRole('heading', { name: 'Your calendar' })).toBeFocused();
    await expect(cal.getByRole('button', { name: 'Add to my calendar' })).toBeVisible();
    expect(server.calls).toContain('revoke');
  });

  test('without a connection, nothing changes and it says what to do', async ({ page }) => {
    await routeFeed(page, { fail: true });
    await page.goto('/me');
    const cal = section(page);
    await cal.getByRole('button', { name: 'Add to my calendar' }).click();
    await expect(cal.getByRole('status')).toHaveText(
      'That didn’t work. Check your connection and try again.',
    );
    await expect(cal.getByLabel('Calendar address')).toHaveCount(0);
  });

  test('in Spanish', async ({ page }) => {
    await routeFeed(page, { since: '2026-12-01T09:00:00+00:00', locale: 'es' });
    await page.goto('/me');
    const cal = section(page, 'Tu calendario');
    await expect(cal).toContainText('en tu calendario desde el 1 de diciembre de 2026.');
    await expect(cal.getByRole('button', { name: 'Pedir un enlace nuevo' })).toBeVisible();
  });
});

test.describe('Me: calendar feed, more ways it goes', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('turned off while the new link is still showing, the link goes too', async ({ page }) => {
    await routeFeed(page);
    await page.goto('/me');
    const cal = section(page);
    await cal.getByRole('button', { name: 'Add to my calendar' }).click();
    await expect(cal.getByLabel('Calendar address')).toBeVisible();
    await cal.getByRole('button', { name: 'Turn off' }).click();
    await expect(cal).toContainText('Turn it off? Your calendar will stop showing your sessions.');
    await cal.getByRole('button', { name: 'Turn off' }).click();
    await expect(cal.getByRole('status')).toHaveText('Your calendar link is off.');
    await expect(cal.getByLabel('Calendar address')).toHaveCount(0);
    await expect(cal.getByRole('link', { name: 'Open in my calendar' })).toHaveCount(0);
    await expect(cal.getByRole('button', { name: 'Add to my calendar' })).toBeVisible();
  });

  test('a turn-off that fails keeps the feed as it was and says so', async ({ page }) => {
    await routeFeed(page, { since: '2026-12-01T09:00:00+00:00', failOff: true });
    await page.goto('/me');
    const cal = section(page);
    await cal.getByRole('button', { name: 'Turn off' }).click();
    await expect(cal).toContainText('Turn it off? Your calendar will stop showing your sessions.');
    await cal.getByRole('button', { name: 'Turn off' }).click();
    await expect(cal.getByRole('status')).toHaveText(
      'That didn’t work. Check your connection and try again.',
    );
    await expect(cal).toContainText('in your calendar since 1 December 2026.');
  });

  test('a new link shows at once, even if the connection goes right after', async ({ page, context }) => {
    const server = await routeFeed(page, { since: '2026-12-01T09:00:00+00:00' });
    await page.goto('/me');
    const cal = section(page);
    await expect(cal).toContainText('in your calendar since 1 December 2026.');
    // From here every read fails, as if the signal went just after the link was made.
    await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, async (route) => {
      server.calls.push('my');
      await context.setOffline(true);
      await route.abort('internetdisconnected');
    });
    await cal.getByRole('button', { name: 'Get a new link' }).click();
    await cal.getByRole('button', { name: 'Get a new link' }).click();
    await expect(cal.getByLabel('Calendar address')).toHaveValue(feed(TOKENS[0] ?? ''));
    await context.setOffline(false);
  });
});

test.describe('Me: calendar feed, asked again', () => {
  test('"Keep it" leaves the feed as it was, and nothing is sent', async ({ page }) => {
    await signIn(page);
    const server = await routeFeed(page, { since: '2026-12-01T09:00:00+00:00' });
    await page.goto('/me');
    const cal = section(page);
    await cal.getByRole('button', { name: 'Turn off' }).click();
    await expect(cal.getByRole('button', { name: 'Keep it' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cal.getByRole('heading', { name: 'Your calendar' })).toBeFocused();
    await expect(cal.getByRole('button', { name: 'Get a new link' })).toBeVisible();
    expect(server.calls.filter((c) => c !== 'my')).toEqual([]);
  });
});

test.describe('Me: calendar feed, no clipboard', () => {
  test('a copy that fails selects the link and says to copy it by hand', async ({ page }) => {
    await signIn(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('denied')) },
      });
    });
    await routeFeed(page);
    await page.goto('/me');
    const cal = section(page);
    await cal.getByRole('button', { name: 'Add to my calendar' }).click();
    // Nothing selected yet (focusing the new field selects it): the copy failing must select it.
    await cal.getByLabel('Calendar address').evaluate((el: HTMLTextAreaElement) => {
      el.setSelectionRange(0, 0);
    });
    await cal.getByRole('button', { name: 'Copy link' }).click();
    await expect(cal.getByRole('status')).toHaveText('Couldn’t copy. Select the link and copy it yourself.');
    const selected = await cal
      .getByLabel('Calendar address')
      .evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));
    expect(selected).toBe(feed(TOKENS[0] ?? ''));
  });
});
