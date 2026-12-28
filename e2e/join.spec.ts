import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BACKEND, blockBackend } from './session';

// /join without a reachable back end: every send looks the same (brief §5: nobody can find out
// who is a client) and a code is simply not accepted. The full invite → code → onboarding path
// against local Supabase lands with the invite-client function.

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
// The routed back end accepts every send and refuses every code it is given, so these runs
// are the same on a laptop with local Supabase running as in CI. More routed answers (an
// unreachable server, a good code) live in join-auth.spec.ts.
test.beforeEach(async ({ page }) => {
  await blockBackend(page);
  await page.route(`${BACKEND}/auth/v1/otp*`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  );
  await page.route(`${BACKEND}/auth/v1/verify*`, (route) =>
    route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'otp_expired', msg: 'Token has expired or is invalid' }),
    }),
  );
});

const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

async function expectNoSeriousAxe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

test.describe('join on an iPhone Safari tab @core', () => {
  test.use({ userAgent: IPHONE_SAFARI, locale: 'en-GB' });

  test('shows the Home Screen guide before asking for a code', async ({ page }) => {
    await page.goto('/join#email=ana%40example.com');
    await expect(
      page.getByRole('heading', { level: 1, name: /add the app to your home screen/i }),
    ).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(3);
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expectNoSeriousAxe(page);

    await page.getByRole('button', { name: /continue in the browser/i }).click();
    await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue('ana@example.com');
  });
});

test.describe('join on Android or desktop @core', () => {
  test.use({ userAgent: ANDROID_CHROME, locale: 'en-GB' });

  test('goes straight to email, keeps the email out of the URL, and treats every send alike', async ({
    page,
  }) => {
    await page.goto('/join#email=Ana%40Example.com');
    const email = page.getByRole('textbox', { name: 'Email' });
    await expect(email).toHaveValue('ana@example.com');
    await expect(page).toHaveURL(/\/join$/);
    await expect(page.getByText('Grant Rogers', { exact: true })).toBeVisible();
    const box = await email.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(300);
    await expectNoSeriousAxe(page);

    await page.getByRole('button', { name: 'Send me a code' }).click();
    await expect(
      page.getByText('If you’ve been invited, a code is on its way to ana@example.com.'),
    ).toBeVisible();
    const code = page.getByRole('textbox', { name: '6-digit code' });
    await expect(code).toBeFocused();
    await expect(code).toHaveAttribute('inputmode', 'numeric');
    await expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    await expect(code).toHaveAccessibleDescription(/check your spam/i);
    await expect(page.getByText(/new code in \d+ s/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send a new code' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Enter all 6 digits.');
  });

  test('asking for all 6 digits keeps what was typed, and typing clears the message', async ({ page }) => {
    await page.goto('/join#email=ana%40example.com');
    await page.getByRole('button', { name: 'Send me a code' }).click();
    const code = page.getByRole('textbox', { name: '6-digit code' });
    await code.pressSequentially('123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Enter all 6 digits.');
    await expect(code).toBeFocused();
    await page.keyboard.type('4');
    await expect(code).toHaveValue('1234');
    await expect(page.getByRole('alert')).toHaveText('');
    // The real input's text never shows through the drawn boxes, even when selected.
    await code.selectText();
    expect(await code.evaluate((el) => getComputedStyle(el).webkitTextFillColor)).toBe('rgba(0, 0, 0, 0)');
    await expectNoSeriousAxe(page);
  });

  test('a pasted code is cleaned, auto-submits and is refused calmly', async ({ page }) => {
    await page.goto('/join#email=ana%40example.com');
    await page.getByRole('button', { name: 'Send me a code' }).click();
    const code = page.getByRole('textbox', { name: '6-digit code' });
    await code.fill('123 456');
    await expect(code).toHaveValue('123456');
    await expect(page.getByRole('alert')).toHaveText(
      'That code didn’t work. Check it, or send a new one below.',
    );
    await expect(code).toHaveAttribute('aria-invalid', 'true');
    await expect(code).toBeFocused();
    expect(await code.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([
      0, 6,
    ]);

    await page.getByRole('button', { name: 'Use a different email' }).click();
    await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
  });

  test('an implausible email is caught before any request', async ({ page }) => {
    let authCalls = 0;
    page.on('request', (r) => {
      if (r.url().includes('/auth/v1/')) authCalls++;
    });
    await page.goto('/join?lang=es');
    await page.getByRole('textbox', { name: 'Correo electrónico' }).fill('ana@');
    await page.getByRole('button', { name: 'Envíame un código' }).click();
    await expect(page.getByRole('alert')).toHaveText('Parece que falta algo en el correo.');
    await expect(page.getByRole('textbox', { name: 'Correo electrónico' })).toBeFocused();
    expect(authCalls).toBe(0);
  });

  test('an empty email asks for one, in either language, before any request', async ({ page }) => {
    let authCalls = 0;
    page.on('request', (r) => {
      if (r.url().includes('/auth/v1/')) authCalls++;
    });
    await page.goto('/join');
    await page.getByRole('textbox', { name: 'Email' }).fill('   ');
    await page.getByRole('button', { name: 'Send me a code' }).click();
    await expect(page.getByRole('alert')).toHaveText('Add your email address.');
    await expect(page.getByRole('textbox', { name: 'Email' })).toBeFocused();
    await page.goto('/join?lang=es');
    await page.getByRole('button', { name: 'Envíame un código' }).click();
    await expect(page.getByRole('alert')).toHaveText('Escribe tu correo electrónico.');
    expect(authCalls).toBe(0);
  });
});
