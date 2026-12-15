import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, fakeSession, signIn, TEST_USER_ID, routeTodayReads } from './session';

// /join against routed Supabase answers (brief §5): the screen is the same whatever the server says
// about an email, a refused code reads calmly, an unreachable server says so, and a good code
// signs in, activates the membership and lands on Today. Every call these tests make is routed.

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

// Every test here relies on routed answers. Once a page has registered the service worker, a
// reloaded or second page is controlled by it, and page.route() cannot see requests a service
// worker handles (WebKit), so routed answers would be missed. These tests are about sign-in, not
// the service worker (delivery.spec.ts covers that).
test.use({ serviceWorkers: 'block' });

const json = (status: number, body: object) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function sendCodeTo(page: Page, email: string) {
  await page.goto(`/join#email=${encodeURIComponent(email)}`);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByRole('textbox', { name: '6-digit code' })).toBeFocused();
}

test.describe('signed-out and signed-in routing @core', () => {
  test.use({ userAgent: IPHONE_SAFARI, locale: 'en-GB' });

  test('the installed iPhone app with no session opens on the email step', async ({ page }) => {
    const attempted = await blockBackend(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true });
    });
    await page.goto('/today');
    await expect(page).toHaveURL(/\/join$/);
    await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /add the app to your home screen/i })).toHaveCount(0);
    expect(attempted).toEqual([]);
  });

  test('a signed-in client who opens /join goes to Today', async ({ page }) => {
    const attempted = await blockBackend(page);
    await routeTodayReads(page);
    await signIn(page);
    await page.goto('/join');
    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(attempted).toEqual([]);
  });

  test('an app start retries activation until the link is accepted, then stops', async ({ page }) => {
    const attempted = await blockBackend(page);
    await routeTodayReads(page);
    const rpcCalls: string[] = [];
    let linkStatus = 'invited';
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, async (route) => {
      rpcCalls.push(route.request().headers().authorization ?? '');
      await route.fulfill({ status: 204 });
    });
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, (route) =>
      json(200, [{ status: linkStatus }])(route),
    );
    await signIn(page, { activated: false });
    const flag = () => page.evaluate((id) => localStorage.getItem(`grw-activated:${id}`), TEST_USER_ID);

    // The RPC ran but the link still reads as invited: nothing is marked done, so keep trying.
    const linkRead = page.waitForEvent('requestfinished', (r) => r.url().includes('/rest/v1/coach_clients'));
    await page.goto('/today');
    await expect.poll(() => rpcCalls.length).toBe(1);
    expect(rpcCalls[0]).toMatch(/^Bearer \S+\.\S+\.\S+$/);
    await linkRead;
    // One task for the page to handle the answer; the reload below is the real proof.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(await flag()).toBeNull();

    // Re-invited and accepted on the next start: retries stop.
    linkStatus = 'active';
    await page.reload();
    await expect.poll(() => rpcCalls.length).toBe(2);
    await expect.poll(flag).toBe('1');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(rpcCalls).toHaveLength(2);
    expect(attempted).toEqual([]);
  });
});

test.describe('sending a code reveals nothing @core', () => {
  test.use({ userAgent: ANDROID_CHROME, locale: 'en-GB' });

  const answers = [
    { label: 'an invited email (200)', status: 200, body: {} },
    {
      label: 'an unknown email (422)',
      status: 422,
      body: { code: 'otp_disabled', msg: 'Signups not allowed for otp' },
    },
    {
      label: 'a rate limit (429)',
      status: 429,
      body: {
        code: 'over_email_send_rate_limit',
        msg: 'For security purposes, you can only request this after 60 seconds.',
      },
    },
  ];

  test('a send that never left the device says so and stays on the email step', async ({ page }) => {
    await blockBackend(page);
    await page.goto('/join#email=ana%40example.com');
    await page.getByRole('button', { name: 'Send me a code' }).click();
    // The field keeps its own (empty) alert region; the message is the alert with text.
    const shown = page.getByRole('alert').filter({ hasText: /\S/ });
    await expect(shown).toHaveText('We couldn’t connect. Check your connection and try again.');
    await expect(page.getByRole('textbox', { name: 'Email' })).toBeFocused();
    // Read with the field, as its description; nothing is wrong with the address, so not invalid.
    await expect(page.getByRole('textbox', { name: 'Email' })).toHaveAccessibleDescription(
      /We couldn’t connect\. Check your connection and try again\./,
    );
    await expect(page.getByRole('textbox', { name: 'Email' })).not.toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('textbox', { name: '6-digit code' })).toHaveCount(0);
    // Typing again clears the message.
    await page.getByRole('textbox', { name: 'Email' }).press('End');
    await page.getByRole('textbox', { name: 'Email' }).pressSequentially('m');
    await expect(shown).toHaveCount(0);
  });

  test('every answer from the server gives the same screen', async ({ context }) => {
    const screens: string[] = [];
    for (const { label, status, body } of answers) {
      const page = await context.newPage();
      const attempted = await blockBackend(page);
      const requests: unknown[] = [];
      await page.route(`${BACKEND}/auth/v1/otp*`, async (route) => {
        requests.push(route.request().postDataJSON());
        await json(status, body)(route);
      });
      await sendCodeTo(page, 'ana@example.com');
      expect(requests, label).toHaveLength(1);
      expect(requests[0], label).toMatchObject({ email: 'ana@example.com', create_user: false });
      expect(attempted, label).toEqual([]);
      // The countdown may tick between runs; everything else must match exactly.
      screens.push((await page.locator('main').ariaSnapshot()).replace(/\d+ s\b/g, 'N s'));
      await page.close();
    }
    expect(screens[1]).toBe(screens[0]);
    expect(screens[2]).toBe(screens[0]);
  });
});

test.describe('checking the code @core', () => {
  test.use({ userAgent: ANDROID_CHROME, locale: 'en-GB' });

  test.beforeEach(async ({ page }) => {
    await blockBackend(page);
    await page.route(`${BACKEND}/auth/v1/otp*`, json(200, {}));
  });

  test('a refused code reads calmly', async ({ page }) => {
    await page.route(
      `${BACKEND}/auth/v1/verify*`,
      json(403, { code: 'otp_expired', msg: 'Token has expired or is invalid' }),
    );
    await sendCodeTo(page, 'ana@example.com');
    await page.getByRole('textbox', { name: '6-digit code' }).fill('123456');
    await expect(page.getByRole('alert')).toHaveText(
      'That code didn’t work. Check it, or send a new one below.',
    );
  });

  test('an unreachable server says so instead of blaming the code', async ({ page }) => {
    await page.route(`${BACKEND}/auth/v1/verify*`, (route) => route.abort('internetdisconnected'));
    await sendCodeTo(page, 'ana@example.com');
    await page.getByRole('textbox', { name: '6-digit code' }).fill('123456');
    await expect(page.getByRole('alert')).toHaveText(
      'We couldn’t connect. Check your connection and try again.',
    );
  });

  test('offline on the code step keeps the code and never marks it invalid', async ({ page }) => {
    await page.route(`${BACKEND}/auth/v1/verify*`, (route) => route.abort('internetdisconnected'));
    await sendCodeTo(page, 'ana@example.com');
    const code = page.getByRole('textbox', { name: '6-digit code' });
    await code.fill('123456');
    const shown = page.getByRole('alert').filter({ hasText: /\S/ });
    await expect(shown).toHaveText('We couldn’t connect. Check your connection and try again.');
    await expect(code).toHaveAccessibleDescription(/We couldn’t connect/);
    await expect(code).not.toHaveAttribute('aria-invalid', 'true');
    await expect(code).toHaveValue('123456');
    // Typing again clears the message.
    await code.press('Backspace');
    await expect(shown).toHaveCount(0);
  });

  test('a resend that cannot connect says so without marking the code invalid', async ({ page }) => {
    await page.clock.install();
    await sendCodeTo(page, 'ana@example.com');
    await page.route(`${BACKEND}/auth/v1/otp*`, (route) => route.abort('internetdisconnected'));
    await page.clock.runFor(61_000);
    await page.getByRole('button', { name: 'Send a new code' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveText(
      'We couldn’t connect. Check your connection and try again.',
    );
    await expect(page.getByRole('textbox', { name: '6-digit code' })).not.toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(page.getByRole('status')).toHaveText('');
  });

  test('an offline resend after a wrong code reports the connection, not the old code', async ({ page }) => {
    await page.clock.install();
    await page.route(
      `${BACKEND}/auth/v1/verify*`,
      json(403, { code: 'otp_expired', msg: 'Token has expired or is invalid' }),
    );
    await sendCodeTo(page, 'ana@example.com');
    const code = page.getByRole('textbox', { name: '6-digit code' });
    await code.fill('000000');
    const shown = page.getByRole('alert').filter({ hasText: /\S/ });
    await expect(shown).toHaveText(/That code didn’t work/);
    let release: () => void = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    await page.route(`${BACKEND}/auth/v1/otp*`, async (route) => {
      await held;
      await route.abort('internetdisconnected');
    });
    await page.clock.runFor(61_000);
    const resend = page.getByRole('button', { name: 'Send a new code' });
    await resend.click();
    // While the request is out, the old message is gone, so the answer is announced as new.
    await expect(shown).toHaveCount(0);
    release();
    await expect(shown).toHaveText('We couldn’t connect. Check your connection and try again.');
    await expect(code).not.toHaveAttribute('aria-invalid', 'true');
  });

  test('a second offline resend empties the message first, so it is announced again', async ({ page }) => {
    await page.clock.install();
    await sendCodeTo(page, 'ana@example.com');
    // Each resend is held until released, so the empty state in between can be seen.
    const held: (() => void)[] = [];
    await page.route(`${BACKEND}/auth/v1/otp*`, async (route) => {
      await new Promise<void>((r) => held.push(r));
      await route.abort('internetdisconnected');
    });
    await page.clock.runFor(61_000);
    const shown = page.getByRole('alert').filter({ hasText: /\S/ });
    const resend = page.getByRole('button', { name: 'Send a new code' });
    for (let i = 0; i < 2; i++) {
      await resend.click();
      await expect.poll(() => held.length).toBe(i + 1);
      await expect(shown).toHaveCount(0);
      held[i]?.();
      await expect(shown).toHaveText('We couldn’t connect. Check your connection and try again.');
    }
  });

  test('a good code signs in, activates the membership and lands on Today', async ({ page }) => {
    const verify: unknown[] = [];
    const rpcCalls: string[] = [];
    await page.route(`${BACKEND}/auth/v1/verify*`, async (route) => {
      verify.push(route.request().postDataJSON());
      await json(200, fakeSession())(route);
    });
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, async (route) => {
      rpcCalls.push(route.request().method());
      await route.fulfill({ status: 204 });
    });
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, [{ status: 'active' }]));
    await sendCodeTo(page, 'ana@example.com');
    await page.getByRole('textbox', { name: '6-digit code' }).fill('123 456');
    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(verify).toEqual([
      expect.objectContaining({ email: 'ana@example.com', token: '123456', type: 'email' }),
    ]);
    await expect.poll(() => rpcCalls).toEqual(['POST']);
  });

  test('a new code moves focus back to the code and is announced', async ({ page }) => {
    await page.clock.install();
    await sendCodeTo(page, 'ana@example.com');
    await page.getByRole('button', { name: 'Use a different email' }).click();
    // Back on the email step, the field has focus and resubmitting doesn't send another code.
    await expect(page.getByRole('textbox', { name: 'Email' })).toBeFocused();
    await page.getByRole('button', { name: 'Send me a code' }).click();
    await expect(page.getByRole('textbox', { name: '6-digit code' })).toBeFocused();
    await expect(page.getByRole('status')).toHaveText('');

    await page.clock.runFor(61_000);
    await page.getByRole('button', { name: 'Send a new code' }).click();
    await expect(page.getByRole('textbox', { name: '6-digit code' })).toBeFocused();
    const status = page.getByRole('status');
    await expect(status).toHaveText('New code sent.');
    await expect(status).toBeVisible();
    await expect(page.getByText(/^Another in \d+ s$/)).toBeVisible();

    // A second resend empties the region first, then fills it again, so it is announced again.
    await page.clock.runFor(61_000);
    await expect(status).toHaveText('');
    await page.getByRole('button', { name: 'Send a new code' }).click();
    await expect(status).toHaveText('New code sent.');

    // Typing the code clears the message and goes back to the plain countdown.
    await page.keyboard.type('1');
    await expect(status).toHaveText('');
    await expect(page.getByText(/^New code in \d+ s$/)).toBeVisible();
  });
});
