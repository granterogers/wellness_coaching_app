import { expect, test, type Page } from '@playwright/test';
import { coachSession, json, noSeriousAxeViolations, openSignedIn, routeCoach, type Factor } from './coach';
import { BACKEND } from './session';

// The coach's roster (brief §7, §10) over routed view rows: who needs attention comes first, each
// flag reads as words, the sparklines say their facts, and a client without consent shows no data.
// The rows' contents come from coach_client_summary, tested in pgTAP (031) and live
// (e2e/live/flags.spec.ts); the live pulse is tested in pgTAP (032).

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];

function localDate(offset: number): string {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

/** 28 days ending today; `fill` sets a day by its offset from today (0 today, −27 the first). */
function days(fill: (offset: number) => Partial<Record<string, unknown>> = () => ({})) {
  return Array.from({ length: 28 }, (_, i) => ({
    day: localDate(i - 27),
    due: 2,
    done: 2,
    rest: false,
    mood_sum: 4,
    mood_count: 1,
    ...fill(i - 27),
  }));
}

const base = {
  coach_id: 'coach',
  timezone: 'UTC',
  status: 'active',
  invited_at: new Date(Date.now() - 60 * 86_400_000).toISOString(),
  started_on: localDate(-59),
  today: localDate(0),
  programme_id: 'p',
  programme_starts_on: localDate(-22),
  programme_ends_on: localDate(67),
  health_consent: true,
  sees_logs: true,
  last_active_at: new Date().toISOString(),
  days: days(),
  unheard_voice_notes: 0,
  health_updated: false,
};

const ROWS = [
  { ...base, client_id: 'ana', full_name: 'Ana Ruiz' },
  {
    ...base,
    client_id: 'tomas',
    full_name: 'Tomás Ortega',
    last_active_at: new Date(Date.now() - 4 * 86_400_000).toISOString(),
    days: days((o) => (o >= -3 ? { done: 0, mood_count: 0, mood_sum: 0 } : o >= -6 ? { mood_sum: 1 } : {})),
  },
  {
    ...base,
    client_id: 'lucia',
    full_name: 'Lucía Marín',
    unheard_voice_notes: 2,
    days: days((o) => (o === -1 ? { rest: true } : {})),
  },
  {
    ...base,
    client_id: 'mei',
    full_name: 'Mei Chen',
    health_consent: false,
    sees_logs: false,
    last_active_at: null,
    days: [],
  },
  {
    ...base,
    client_id: 'sam',
    full_name: 'Sam Patel',
    status: 'invited',
    invited_at: new Date(Date.now() - 5 * 86_400_000).toISOString(),
    started_on: null,
    programme_id: null,
    programme_starts_on: null,
    programme_ends_on: null,
    health_consent: false,
    sees_logs: false,
    last_active_at: null,
    days: [],
  },
  {
    ...base,
    client_id: 'nuno',
    full_name: 'Nuno Alves',
    status: 'ended',
    programme_id: null,
    programme_starts_on: null,
    programme_ends_on: null,
  },
  {
    ...base,
    client_id: 'wendy',
    full_name: 'Withdrawn Invite',
    status: 'withdrawn',
    sees_logs: false,
    days: [],
  },
];

async function openRoster(page: Page, rows: unknown[] = ROWS) {
  const attempted = await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
  const asked: string[] = [];
  await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, async (route) => {
    asked.push(route.request().url());
    await json(200, rows)(route);
  });
  await openSignedIn(page, coachSession('aal2', FACTORS));
  return { attempted, asked };
}

const clientNames = (page: Page) =>
  page
    .getByRole('table', { name: 'Your clients, those needing attention first' })
    .locator('tbody th .roster-name');

test.describe('roster', () => {
  test('clients needing attention come first, each flag in words @core', async ({ page }) => {
    const { attempted, asked } = await openRoster(page);
    await expect(page.getByRole('heading', { level: 2, name: 'Clients' })).toBeVisible();
    // Consent, then voice note, then no activity (with mood), then the invite; Ana has none.
    await expect(clientNames(page)).toHaveText([
      'Mei Chen',
      'Lucía Marín',
      'Tomás Ortega',
      'Sam Patel',
      'Ana Ruiz',
    ]);
    const row = (name: string) =>
      page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(name) }) });
    await expect(row('Mei Chen').getByRole('listitem')).toHaveText(['Consent withdrawn']);
    await expect(row('Lucía Marín').getByRole('listitem')).toHaveText(['Voice note to hear']);
    // From Wednesday his week (nothing in the last four days) is under half too.
    const isoDay = new Date().getUTCDay() || 7;
    await expect(row('Tomás Ortega').getByRole('listitem')).toHaveText([
      'No activity',
      'Mood dropping',
      ...(isoDay >= 3 ? ['Low week'] : []),
    ]);
    await expect(row('Sam Patel').getByRole('listitem')).toHaveText(['Invite not accepted']);
    await expect(row('Ana Ruiz').getByRole('listitem')).toHaveCount(0);

    // Programme day, the sparklines' facts, last active and voice notes.
    await expect(row('Ana Ruiz').getByLabel('Day 23 of 90')).toHaveText('D23/90');
    await expect(
      row('Ana Ruiz').getByRole('img', { name: '28 of 28 practices done in the last 14 days' }),
    ).toBeVisible();
    await expect(
      row('Ana Ruiz').getByRole('img', { name: 'Average feeling 4.0 out of 5 in the last 14 days' }),
    ).toBeVisible();
    await expect(row('Ana Ruiz').getByRole('cell', { name: 'Today' })).toBeVisible();
    await expect(
      row('Lucía Marín').getByRole('img', { name: '26 of 26 practices done in the last 14 days' }),
    ).toBeVisible();
    await expect(row('Lucía Marín').locator('td').last()).toHaveText('2');
    await expect(row('Tomás Ortega').getByRole('cell', { name: '4 days ago' })).toBeVisible();

    // Without consent: no figures at all, said in words. An invite has nothing yet.
    await expect(row('Mei Chen').getByRole('cell', { name: 'Not shared (consent withdrawn)' })).toBeVisible();
    await expect(row('Mei Chen').getByRole('img')).toHaveCount(0);
    await expect(row('Sam Patel').getByText('Invited')).toBeVisible();
    await expect(row('Sam Patel').getByRole('cell', { name: 'Not started yet' })).toBeVisible();

    // Past clients apart; a withdrawn invite isn't a client.
    await expect(page.getByRole('heading', { level: 3, name: 'Past clients' })).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Clients whose coaching has ended' }).getByRole('rowheader'),
    ).toHaveText([/Nuno Alves/]);
    await expect(page.getByText('Withdrawn Invite')).toHaveCount(0);

    // Only the coach's own rows are asked for (RLS decides the rest).
    expect(asked.every((url) => new URL(url).searchParams.get('coach_id')?.startsWith('eq.'))).toBe(true);
    expect(attempted).toEqual([]);
    await noSeriousAxeViolations(page);
  });

  test('in Spanish, with dark mode', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openRoster(page);
    await expect(page.getByRole('heading', { level: 2, name: 'Clientes' })).toBeVisible();
    await expect(page.getByText('Consentimiento retirado', { exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Hace 4 días' })).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('no clients yet: a calm empty state', async ({ page }) => {
    await openRoster(page, []);
    await expect(page.getByText('No clients yet')).toBeVisible();
    await expect(page.getByText('Invite your first client below.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Invite a client' })).toBeVisible();
  });

  test('a failed load offers a retry that works', async ({ page }) => {
    await routeCoach(page, { factors: FACTORS });
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
    let calls = 0;
    await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, async (route) => {
      calls += 1;
      // The first load fails, including the query's own retry.
      await (calls <= 2 ? json(500, { message: 'down' }) : json(200, ROWS))(route);
    });
    await openSignedIn(page, coachSession('aal2', FACTORS));
    await expect(page.getByText('Your clients didn’t load')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(clientNames(page)).toHaveCount(5);
  });
});
