import { expect, test, type Page, type Route } from '@playwright/test';
import { coachSession, json, noSeriousAxeViolations, openSignedIn, routeCoach, type Factor } from './coach';
import { BACKEND } from './session';

// The coach's email updates (DECISIONS 2026-12-29) over routed RPCs and a routed coach-notify: the
// sign-in address with no code, another address confirmed with its code (a wrong one first), the
// switches saved in the RPC's names, a test email, and Spanish. Who may do what is pgTAP 062's
// business; the function's is its Deno tests'.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const NOTIFY = `${BACKEND}/functions/v1/coach-notify`;

type Settings = {
  address: string | null;
  sign_in_address: string;
  pending_address: string | null;
  code_expires_at: string | null;
  daily_digest: boolean;
  digest_time: string;
  on_first_signin: boolean;
  on_setup_done: boolean;
  timezone: string;
};

const START: Settings = {
  address: null,
  sign_in_address: 'coach@example.com',
  pending_address: null,
  code_expires_at: null,
  daily_digest: false,
  digest_time: '07:30:00',
  on_first_signin: false,
  on_setup_done: false,
  timezone: 'Europe/London',
};

interface Calls {
  rpc: { name: string; body: unknown }[];
  notify: { body: unknown; authorization: string | undefined }[];
}

/**
 * Opens /coach/notifications with the settings the server holds in `state.settings` (each RPC that
 * changes them changes it too), and `answers` for coach-notify and confirm_coach_email.
 */
async function open(
  page: Page,
  state: { settings: Settings },
  answers: {
    notify?: (body: { action: string }) => [number, unknown];
    confirm?: (code: string) => string;
  } = {},
) {
  await routeCoach(page, { factors: FACTORS });
  const calls: Calls = { rpc: [], notify: [] };
  await page.route(`${BACKEND}/rest/v1/rpc/coach_email_settings*`, (route) =>
    json(200, state.settings)(route),
  );
  for (const name of ['set_coach_email_settings', 'confirm_coach_email']) {
    await page.route(`${BACKEND}/rest/v1/rpc/${name}*`, async (route: Route) => {
      const body: unknown = route.request().postDataJSON();
      calls.rpc.push({ name, body });
      if (name === 'set_coach_email_settings') {
        const b = body as {
          daily_digest: boolean;
          digest_time: string;
          on_first_signin: boolean;
          on_setup_done: boolean;
        };
        state.settings = { ...state.settings, ...b, digest_time: `${b.digest_time}:00` };
        await route.fulfill({ status: 204 });
      } else {
        const answer = answers.confirm?.((body as { code: string }).code) ?? 'confirmed';
        if (answer === 'confirmed')
          state.settings = {
            ...state.settings,
            address: state.settings.pending_address,
            pending_address: null,
            code_expires_at: null,
          };
        await json(200, answer)(route);
      }
    });
  }
  await page.route(NOTIFY, async (route: Route) => {
    // Playwright answers the CORS preflight itself, so only the POST arrives here.
    const body = route.request().postDataJSON() as { action: string; address?: string };
    calls.notify.push({ body, authorization: (await route.request().allHeaders()).authorization });
    const [status, reply] = answers.notify?.(body) ?? [200, { result: 'sent' }];
    if (status === 200 && body.action === 'code' && (reply as { result?: string }).result === 'sent')
      state.settings = {
        ...state.settings,
        pending_address: body.address ?? null,
        code_expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      };
    await json(status, reply)(route);
  });
  const session = coachSession('aal2', FACTORS);
  await openSignedIn(page, session, '/coach/notifications');
  return { calls, session };
}

test.describe('notifications', () => {
  test('@core the sign-in address is confirmed with a code too, and the switches are saved', async ({
    page,
  }) => {
    const state = { settings: START };
    const { calls, session } = await open(page, state);
    await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeFocused();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Notifications' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByText('No address yet. Nothing is sent until you choose one.')).toBeVisible();
    await expect(
      page.getByText('Times are in your time zone, Europe/London.', { exact: false }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send a test email' })).toBeDisabled();
    await noSeriousAxeViolations(page);

    // The button fills in the sign-in address and sends it a code, as for any other address.
    await page.getByRole('button', { name: 'Use my sign-in address (coach@example.com)' }).click();
    const code = page.getByRole('textbox', { name: 'Code from the email' });
    await expect(code).toBeFocused();
    await expect(code).toHaveAccessibleDescription(
      'Code sent to coach@example.com. It works for 15 minutes.',
    );
    expect(calls.notify).toEqual([
      {
        body: { action: 'code', address: 'coach@example.com' },
        authorization: `Bearer ${session.access_token}`,
      },
    ]);
    await expect(page.getByText('No address yet. Nothing is sent until you choose one.')).toBeVisible();
    await code.fill('123456');
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('Done: emails will go to coach@example.com.')).toBeVisible();
    // The code form goes, so its section's heading takes the focus.
    await expect(page.getByRole('heading', { level: 2, name: 'Where to send them' })).toBeFocused();
    await expect(page.getByText('Sending to coach@example.com.')).toBeVisible();
    // Already the address in use: the button goes.
    await expect(page.getByRole('button', { name: /Use my sign-in address/ })).toHaveCount(0);

    await page.getByRole('checkbox', { name: 'A daily summary of your clients' }).check();
    await page.getByLabel('Send it at').fill('06:45');
    await page.getByRole('checkbox', { name: 'When a client signs in for the first time' }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
    expect(calls.rpc.find((c) => c.name === 'set_coach_email_settings')?.body).toEqual({
      daily_digest: true,
      digest_time: '06:45',
      on_first_signin: true,
      on_setup_done: false,
    });
    expect(calls.notify).toHaveLength(1);

    // A cleared time is asked for, and nothing is saved.
    const saves = calls.rpc.length;
    await page.getByLabel('Send it at').fill('');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Choose a time, like 07:30.')).toBeVisible();
    await expect(page.getByLabel('Send it at')).toBeFocused();
    expect(calls.rpc.length).toBe(saves);
    // With the summary off, the time doesn't matter: the one saved before is kept.
    await page.getByRole('checkbox', { name: 'A daily summary of your clients' }).uncheck();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
    expect(calls.rpc.at(-1)).toEqual({
      name: 'set_coach_email_settings',
      body: { daily_digest: false, digest_time: '06:45', on_first_signin: true, on_setup_done: false },
    });
  });

  test('another address is confirmed with its code, a wrong one first', async ({ page }) => {
    const state = { settings: { ...START, address: 'coach@example.com' } };
    const { calls, session } = await open(page, state, {
      confirm: (code) => (code === '654321' ? 'confirmed' : 'wrong'),
    });
    const address = page.getByRole('textbox', { name: 'Another address' });
    await address.fill('not-an-address');
    await page.getByRole('button', { name: 'Send a code' }).click();
    await expect(page.getByText('Enter an email address, like name@example.com.')).toBeVisible();
    await expect(address).toBeFocused();
    expect(calls.notify).toEqual([]);

    await address.fill(' Grant.Updates@Example.com ');
    await page.getByRole('button', { name: 'Send a code' }).click();
    const code = page.getByRole('textbox', { name: 'Code from the email' });
    await expect(code).toBeFocused();
    // The field's own description says where the code went (read with it as it takes the focus).
    await expect(code).toHaveAccessibleDescription(
      'Code sent to grant.updates@example.com. It works for 15 minutes.',
    );
    // The coach's own AAL2 session, so Postgres makes every decision (never a service key).
    expect(calls.notify).toEqual([
      {
        body: { action: 'code', address: 'grant.updates@example.com' },
        authorization: `Bearer ${session.access_token}`,
      },
    ]);
    // Until the new address is confirmed, the old one keeps the emails.
    await expect(page.getByText('Sending to coach@example.com.')).toBeVisible();

    await code.fill('111111');
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('That code isn’t right. Check the email and try again.')).toBeVisible();
    await code.fill('654 321');
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('Done: emails will go to grant.updates@example.com.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Where to send them' })).toBeFocused();
    await expect(page.getByText('Sending to grant.updates@example.com.')).toBeVisible();
    await expect(code).toHaveCount(0);
    expect(calls.rpc.filter((c) => c.name === 'confirm_coach_email').map((c) => c.body)).toEqual([
      { code: '111111' },
      { code: '654321' },
    ]);
    await noSeriousAxeViolations(page);
  });

  test('a test email, and what the page says when it can’t go', async ({ page }) => {
    let tests = 0;
    const state = { settings: { ...START, address: 'coach@example.com' } };
    await open(page, state, {
      notify: (body) =>
        body.action === 'test' && tests++ > 0 ? [429, { error: 'too_many' }] : [200, { result: 'sent' }],
    });
    await expect(page.getByText('Send a test email to coach@example.com.')).toBeVisible();
    await page.getByRole('button', { name: 'Send a test email' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Test email sent. It should arrive in a minute or two.' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Send a test email' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'That’s five tests today. Try again tomorrow.' }),
    ).toBeVisible();
  });

  test('switches saved with no address say where to go next; too many codes say so', async ({ page }) => {
    const state = { settings: START };
    await open(page, state, { notify: () => [429, { error: 'too_many' }] });
    await page.getByRole('checkbox', { name: 'When a client finishes setting up' }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Saved. Choose an address above and they’ll start.' }),
    ).toBeVisible();
    await page.getByRole('textbox', { name: 'Another address' }).fill('other@example.com');
    await page.getByRole('button', { name: 'Send a code' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'That’s a lot of codes for now. Try again later.' }),
    ).toBeVisible();
  });

  test('five wrong tries end the code, and focus goes to the section', async ({ page }) => {
    const state: { settings: Settings } = {
      settings: {
        ...START,
        address: 'coach@example.com',
        pending_address: 'other@example.com',
        code_expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      },
    };
    await open(page, state, {
      confirm: () => {
        state.settings = { ...state.settings, pending_address: null, code_expires_at: null };
        return 'too_many';
      },
    });
    await page.getByRole('textbox', { name: 'Code from the email' }).fill('123456');
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Too many tries. Send a new code.' }),
    ).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Code from the email' })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'Where to send them' })).toBeFocused();
  });

  test('the switches follow a fresh read, but never undo a change not yet saved', async ({ page }) => {
    const state = { settings: { ...START, address: 'coach@example.com' } };
    await open(page, state);
    const daily = page.getByRole('checkbox', { name: 'A daily summary of your clients' });
    const first = page.getByRole('checkbox', { name: 'When a client signs in for the first time' });
    await expect(daily).not.toBeChecked();
    // Saved in another tab; coming back to this one reads the settings again.
    state.settings = { ...state.settings, daily_digest: true, digest_time: '08:15:00' };
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    await expect(daily).toBeChecked();
    await expect(page.getByLabel('Send it at')).toHaveValue('08:15');
    // A change here, not saved yet, stays through the next read.
    await first.check();
    state.settings = { ...state.settings, digest_time: '09:00:00' };
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    await expect(page.getByLabel('Send it at')).toHaveValue('08:15');
    await expect(first).toBeChecked();
  });

  test('in Spanish', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await open(page, { settings: { ...START, address: 'coach@example.com', daily_digest: true } });
    await expect(page.getByRole('heading', { level: 1, name: 'Avisos' })).toBeFocused();
    await expect(page.getByText('Se envían a coach@example.com.')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Un resumen diario de tus clientes' })).toBeChecked();
    await expect(page.getByLabel('Enviarlo a las')).toHaveValue('07:30');
  });
});
