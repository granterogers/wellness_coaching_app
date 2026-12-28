import { expect, test, type Page } from '@playwright/test';
import { coachSession, json, noSeriousAxeViolations, openSignedIn, routeCoach, type Factor } from './coach';
import { BACKEND } from './session';

// The coach's Bookings page (brief §8, Phase 6.5b) over routed RPCs: setting, changing and removing
// the Calendly link (Postgres's answers decide), whether bookings are arriving, and the bookings the
// sync couldn't match. Who may call what is pgTAP 044's business.

test.use({ serviceWorkers: 'block', timezoneId: 'Europe/London' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const LINK = 'https://calendly.com/coach/session';

type LinkRow = { booking_url: string | null; connected: boolean | null; saved_at?: string | null };
type UnmatchedRow = { name: string; email: string; starts_at: string; ends_at: string; cancelled: boolean };

const UNMATCHED: UnmatchedRow[] = [
  {
    name: 'Sam Prospect',
    email: 'sam@example.test',
    starts_at: '2027-01-12T10:00:00Z',
    ends_at: '2027-01-12T10:50:00Z',
    cancelled: false,
  },
  {
    name: 'Lee Other',
    email: 'lee@example.test',
    starts_at: '2027-01-08T15:00:00Z',
    ends_at: '2027-01-08T15:50:00Z',
    cancelled: true,
  },
];

type Options = {
  link?: LinkRow | 'fail';
  unmatched?: UnmatchedRow[] | 'fail';
  save?: (url: string) => [number, unknown];
};

async function open(
  page: Page,
  {
    link = { booking_url: null, connected: null },
    unmatched = UNMATCHED,
    save = (url) => [200, url === '' ? null : url.toLowerCase()],
  }: Options = {},
) {
  await routeCoach(page, { factors: FACTORS });
  const sent: string[] = [];
  await page.route(`${BACKEND}/rest/v1/rpc/coach_booking_link*`, (route) =>
    link === 'fail' ? json(500, { code: 'XX000', message: 'boom' })(route) : json(200, [link])(route),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/calendly_unmatched_bookings*`, (route) =>
    unmatched === 'fail' ? json(500, { code: 'XX000', message: 'boom' })(route) : json(200, unmatched)(route),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/set_booking_link*`, async (route) => {
    const { url } = route.request().postDataJSON() as { url: string };
    sent.push(url);
    const [status, body] = save(url);
    await json(status, body)(route);
  });
  await openSignedIn(page, coachSession('aal2', FACTORS), '/coach/bookings');
  return { sent };
}

test.describe('bookings page', () => {
  test('@core sets the link: checked first, then saved, then waiting for the sync', async ({ page }) => {
    const { sent } = await open(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Bookings' })).toBeFocused();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Bookings' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByText('No link yet: clients can’t book from the app.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove link' })).toHaveCount(0);

    const field = page.getByLabel('Calendly link');
    await field.fill('https://example.com/coach');
    await page.getByRole('button', { name: 'Save link' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'That isn’t a Calendly link' })).toBeVisible();
    await expect(field).toBeFocused();
    expect(sent).toEqual([]);

    await field.fill(' https://calendly.com/Coach/Session/?utm_source=x ');
    await page.getByRole('button', { name: 'Save link' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Saved. Clients can book once Calendly confirms it' }),
    ).toBeVisible();
    expect(sent).toEqual([LINK]);
    await expect(field).toHaveValue(LINK);
    await expect(page.getByRole('button', { name: 'Remove link' })).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('saving an empty field asks for the link, without calling it wrong', async ({ page }) => {
    const { sent } = await open(page);
    await page.getByRole('button', { name: 'Save link' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Paste' })).toHaveText(
      'Paste your Calendly link first. It starts with https://calendly.com/',
    );
    await expect(page.getByText('That isn’t a Calendly link')).toHaveCount(0);
    await expect(page.getByLabel('Calendly link')).toBeFocused();
    expect(sent).toEqual([]);
  });

  test('a connected link can be removed', async ({ page }) => {
    const { sent } = await open(page, { link: { booking_url: LINK, connected: true } });
    await expect(page.getByText('Connected. Bookings are arriving')).toBeVisible();
    await expect(page.getByLabel('Calendly link')).toHaveValue(LINK);
    await page.getByRole('button', { name: 'Remove link' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'No link yet: clients can’t book from the app.' }),
    ).toBeVisible();
    expect(sent).toEqual(['']);
    // The button went with the link: focus is back on the field.
    await expect(page.getByLabel('Calendly link')).toBeFocused();
    await expect(page.getByLabel('Calendly link')).toHaveValue('');
  });

  test('another coach’s link, and a failed save, say so', async ({ page }) => {
    let calls = 0;
    await open(page, {
      save: () =>
        calls++ === 0
          ? [409, { code: '23505', message: 'taken' }]
          : [500, { code: 'XX000', message: 'boom' }],
    });
    const field = page.getByLabel('Calendly link');
    await field.fill(LINK);
    await page.getByRole('button', { name: 'Save link' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Another coach uses that link.' })).toBeVisible();
    await page.getByRole('button', { name: 'Save link' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Couldn’t save the link. Try again.' }),
    ).toBeVisible();
  });

  test('@core lists the bookings to match, soonest first, cancelled ones marked', async ({ page }) => {
    await open(page);
    const items = page.locator('.bookings-item');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('Lee Other');
    await expect(items.nth(0)).toContainText('lee@example.test');
    await expect(items.nth(0)).toContainText('Fri 8 Jan · 15:00–15:50 · Cancelled');
    await expect(items.nth(1)).toContainText('Sam Prospect');
    await expect(items.nth(1)).toContainText('Tue 12 Jan · 10:00–10:50');
    await expect(items.nth(1)).not.toContainText('Cancelled');
  });

  test('nothing to match, and a failed load that a retry mends', async ({ page }) => {
    let fail = true;
    await routeCoach(page, { factors: FACTORS });
    await page.route(
      `${BACKEND}/rest/v1/rpc/coach_booking_link*`,
      json(200, [{ booking_url: LINK, connected: true }]),
    );
    await page.route(`${BACKEND}/rest/v1/rpc/calendly_unmatched_bookings*`, async (route) => {
      if (fail) await json(500, { code: 'XX000', message: 'boom' })(route);
      else await json(200, [])(route);
    });
    await openSignedIn(page, coachSession('aal2', FACTORS), '/coach/bookings');
    const unmatched = page.getByRole('region', { name: 'Bookings to match' });
    await expect(unmatched.getByText('Couldn’t load this')).toBeVisible();
    fail = false;
    await unmatched.getByRole('button', { name: 'Try again' }).click();
    await expect(unmatched.getByText('Nothing to match. Every booking found its client.')).toBeVisible();
  });

  test('a link the sync hasn’t found after half an hour says what to check', async ({ page }) => {
    const saved = new Date(Date.now() - 40 * 60_000).toISOString();
    await open(page, { link: { booking_url: LINK, connected: false, saved_at: saved } });
    await expect(page.getByText('Calendly hasn’t found this link.')).toBeVisible();
    await expect(page.getByText('Clients can’t book until it’s found.')).toBeVisible();
  });

  test('in Spanish', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await open(page, { link: { booking_url: LINK, connected: false } });
    await expect(page.getByRole('heading', { level: 1, name: 'Reservas' })).toBeVisible();
    await expect(
      page.getByText('Guardado. Tus clientes podrán reservar cuando Calendly lo confirme'),
    ).toBeVisible();
    await expect(page.locator('.bookings-item').nth(0)).toContainText('Vie, 8 ene · 15:00–15:50 · Cancelada');
  });
});
