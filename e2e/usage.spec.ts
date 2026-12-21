import { expect, test, type Page } from '@playwright/test';
import { coachSession, json, noSeriousAxeViolations, openSignedIn, routeCoach, type Factor } from './coach';
import { BACKEND } from './session';

// The coach's usage panel (brief §10, §16) over a routed usage_summary: each figure against its free
// plan's limit, a calm note when one gets close, a failed load that a retry mends, and Spanish
// number formats. Who may read the figures is pgTAP 039's business.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];

type Summary = {
  database_bytes: number;
  storage_bytes: number;
  emails_today: number;
  emails_month: number;
  calls_today: number;
  calls_month: number;
  counted_since: string | null;
};

const MB = 1024 * 1024;
const FIGURES: Summary = {
  database_bytes: 14 * MB,
  storage_bytes: 3345,
  emails_today: 85,
  emails_month: 412,
  calls_today: 38,
  calls_month: 1234,
  counted_since: '2026-12-01',
};

async function open(page: Page, answers: (Summary | 'fail')[] = [FIGURES]) {
  await routeCoach(page, { factors: FACTORS });
  const state = { calls: 0 };
  await page.route(`${BACKEND}/rest/v1/rpc/usage_summary*`, async (route) => {
    const answer = answers[Math.min(state.calls, answers.length - 1)] ?? FIGURES;
    state.calls++;
    if (answer === 'fail') await json(500, { code: 'XX000', message: 'boom' })(route);
    else await json(200, answer)(route);
  });
  await openSignedIn(page, coachSession('aal2', FACTORS), '/coach/usage');
  return state;
}

const row = (page: Page, name: string) =>
  page.locator('.usage-row').filter({ has: page.getByRole('term').getByText(name, { exact: true }) });

test.describe('usage panel', () => {
  test('@core shows each figure against its limit, and says when one is getting close', async ({ page }) => {
    await open(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeFocused();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Usage' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(row(page, 'Database').locator('.usage-figure')).toHaveText('14 MB of 500 MB');
    await expect(row(page, 'File storage').locator('.usage-figure')).toHaveText('3.3 kB of 1 GB');
    await expect(row(page, 'Invite emails today').locator('.usage-figure')).toHaveText('85 of 100');
    await expect(row(page, 'Invite emails today')).toContainText('This month: 412 of 3,000.');
    await expect(row(page, 'Server tasks this month').locator('.usage-figure')).toHaveText(
      '1,234 of 500,000',
    );
    await expect(row(page, 'Server tasks this month')).toContainText('Today: 38.');
    // 85 of 100 emails today: close. Nothing else is.
    await expect(page.locator('.usage-near')).toHaveCount(1);
    await expect(row(page, 'Invite emails today').locator('.usage-near')).toHaveText(
      'Getting close to the limit.',
    );
    await expect(page.getByText('Emails and server tasks counted since 1 December 2026.')).toBeVisible();
    await expect(
      page.getByText('Sign-in codes go through the same email account', { exact: false }),
    ).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('checking again asks for fresh figures', async ({ page }) => {
    const state = await open(page, [FIGURES, { ...FIGURES, calls_month: 1300, calls_today: 104 }]);
    await expect(row(page, 'Server tasks this month').locator('.usage-figure')).toHaveText(
      '1,234 of 500,000',
    );
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(row(page, 'Server tasks this month').locator('.usage-figure')).toHaveText(
      '1,300 of 500,000',
    );
    await expect(row(page, 'Server tasks this month')).toContainText('Today: 104.');
    expect(state.calls).toBe(2);
  });

  test('a refresh that fails keeps the figures and says they are the last ones loaded', async ({ page }) => {
    await open(page, [FIGURES, 'fail', 'fail', { ...FIGURES, emails_today: 2 }]);
    await expect(row(page, 'Invite emails today').locator('.usage-figure')).toHaveText('85 of 100');
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'Those figures couldn’t be refreshed, so they’re the last ones loaded. Try again in a moment.',
    );
    await expect(row(page, 'Invite emails today').locator('.usage-figure')).toHaveText('85 of 100');
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(row(page, 'Invite emails today').locator('.usage-figure')).toHaveText('2 of 100');
    await expect(page.getByRole('alert')).toHaveText('');
  });

  test('a failed load says so calmly, and trying again works', async ({ page }) => {
    // One automatic retry, then the page says so.
    await open(page, ['fail', 'fail', FIGURES]);
    await expect(page.getByText('The figures didn’t load')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(row(page, 'Database').locator('.usage-figure')).toHaveText('14 MB of 500 MB');
    await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeFocused();
  });

  test('before anything is counted it says so, and nothing is close', async ({ page }) => {
    await open(page, [
      {
        database_bytes: 9 * MB,
        storage_bytes: 0,
        emails_today: 0,
        emails_month: 0,
        calls_today: 0,
        calls_month: 0,
        counted_since: null,
      },
    ]);
    await expect(page.getByText('No emails or server tasks counted yet.')).toBeVisible();
    await expect(row(page, 'File storage').locator('.usage-figure')).toHaveText('0 kB of 1 GB');
    await expect(page.locator('.usage-near')).toHaveCount(0);
  });

  test('in Spanish, with Spanish number formats', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await open(page, [{ ...FIGURES, storage_bytes: 5.25 * MB, calls_month: 401_000 }]);
    await expect(page.getByRole('heading', { level: 1, name: 'Uso' })).toBeFocused();
    await expect(row(page, 'Archivos').locator('.usage-figure')).toHaveText('5,3 MB de 1 GB');
    await expect(row(page, 'Tareas del servidor este mes').locator('.usage-figure')).toHaveText(
      '401.000 de 500.000',
    );
    // 401,000 of 500,000 calls is past four fifths.
    await expect(row(page, 'Tareas del servidor este mes').locator('.usage-near')).toHaveText(
      'Cerca del límite.',
    );
    await expect(
      page.getByText('Correos y tareas del servidor contados desde el 1 de diciembre de 2026.'),
    ).toBeVisible();
  });
});
