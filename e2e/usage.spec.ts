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
      'Close to today’s limit.',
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
      'These are the last figures loaded; checking again didn’t work. Try again in a moment.',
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
      'Cerca del límite del mes.',
    );
    await expect(
      page.getByText('Correos y tareas del servidor contados desde el 1 de diciembre de 2026.'),
    ).toBeVisible();
  });
});

// This month's downloads, estimated from the files the app signed (DECISIONS 2026-12-30), over a
// routed download_summary. Who may read it is pgTAP 067's business.
test.describe('usage panel: downloads this month', () => {
  const GB = 1024 * MB;
  const NEAR_ES =
    'Cerca de los 5 GB gratuitos de este mes. Cada cliente descarga una grabación o un vídeo una sola vez y lo guarda, así que los vídeos largos nuevos son los que más lo llenan.';
  type Answer = Record<string, unknown> | 'fail';
  /** `answer` for every read, or each in turn (the last one for the rest). */
  async function withDownloads(page: Page, answer: Answer | Answer[], lang?: 'es') {
    const answers = Array.isArray(answer) ? [...answer] : [answer];
    if (lang) {
      await page.addInitScript(() => {
        localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
      });
    }
    await page.clock.setFixedTime(new Date('2026-12-30T12:00:00Z'));
    await routeCoach(page, { factors: FACTORS });
    await page.route(`${BACKEND}/rest/v1/rpc/usage_summary*`, json(200, FIGURES));
    const asked = { calls: 0 };
    await page.route(`${BACKEND}/rest/v1/rpc/download_summary*`, async (route) => {
      asked.calls++;
      const now = (answers.length > 1 ? answers.shift() : answers[0]) ?? 'fail';
      if (now === 'fail') await json(500, { code: 'XX000', message: 'boom' })(route);
      else await json(200, now)(route);
    });
    await openSignedIn(page, coachSession('aal2', FACTORS), '/coach/usage');
    return asked;
  }

  test('@core shows the estimate against the free 5 GB, and says plainly what it counts', async ({
    page,
  }) => {
    const asked = await withDownloads(page, {
      downloads_month: 1.2 * GB,
      files_month: 140,
      counted_since: '2026-11-03',
    });
    const downloads = row(page, 'Downloads this month');
    await expect(downloads.locator('.usage-figure')).toHaveText('About 1.2 GB of 5 GB');
    await expect(downloads).toContainText(
      'An estimate of the recordings, demo videos, and voice and video notes handed out to you and your clients through the app’s links since the 1st (UTC). Your own previews in the library aren’t included.',
    );
    await expect(downloads).toContainText(
      'Supabase’s own meter counts all traffic, on your plan’s billing cycle: see Usage in the Supabase dashboard.',
    );
    // The first download was counted before this month: no "first counted" line.
    await expect(downloads).not.toContainText('The first download was counted');
    await expect(downloads.locator('.usage-near')).toHaveCount(0);
    // Check again asks for the estimate afresh too.
    const before = asked.calls;
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect.poll(() => asked.calls).toBeGreaterThan(before);
    await noSeriousAxeViolations(page);
  });

  test('from about 80% it says it is getting close; in the month of the first download counted, it says when', async ({
    page,
  }) => {
    await withDownloads(page, { downloads_month: 4.25 * GB, files_month: 512, counted_since: '2026-12-15' });
    const downloads = row(page, 'Downloads this month');
    await expect(downloads.locator('.usage-figure')).toHaveText('About 4.3 GB of 5 GB');
    await expect(downloads.locator('.usage-near')).toHaveText(
      'Getting close to this month’s free 5 GB. Each client downloads a recording or video once and keeps it, so new long videos fill it fastest.',
    );
    await expect(downloads).toContainText('The first download was counted on 15 December 2026.');
  });

  test('when the estimate can’t be read, it says so and the other figures stand', async ({ page }) => {
    await withDownloads(page, 'fail');
    await expect(row(page, 'Downloads this month').locator('.usage-figure')).toHaveText(
      'Not available just now',
    );
    await expect(row(page, 'Database').locator('.usage-figure')).toHaveText('14 MB of 500 MB');
    await expect(row(page, 'Downloads this month').locator('.usage-near')).toHaveCount(0);
  });

  test('in Spanish', async ({ page }) => {
    await withDownloads(
      page,
      { downloads_month: 512 * MB, files_month: 60, counted_since: '2026-12-01' },
      'es',
    );
    const downloads = row(page, 'Descargas este mes');
    await expect(downloads.locator('.usage-figure')).toHaveText('Unos 512 MB de 5 GB');
    await expect(downloads).toContainText(
      'entregados a ti y a tus clientes con los enlaces de la app desde el día 1 (UTC). No incluye tus propias vistas previas en la biblioteca.',
    );
    // The first download was counted on the 1st: the month is whole.
    await expect(downloads).not.toContainText('La primera descarga');
    await expect(downloads.locator('.usage-near')).toHaveCount(0);
  });

  test('in Spanish, from about 80% it says it is getting close', async ({ page }) => {
    await withDownloads(
      page,
      { downloads_month: 4.25 * GB, files_month: 512, counted_since: '2026-12-15' },
      'es',
    );
    const downloads = row(page, 'Descargas este mes');
    await expect(downloads.locator('.usage-figure')).toHaveText('Unos 4,3 GB de 5 GB');
    await expect(downloads.locator('.usage-near')).toHaveText(NEAR_ES);
    await expect(downloads).toContainText('La primera descarga se contó el 15 de diciembre de 2026.');
  });

  test('a month with nothing downloaded yet says so plainly', async ({ page }) => {
    await withDownloads(page, { downloads_month: 0, files_month: 0, counted_since: null });
    const downloads = row(page, 'Downloads this month');
    await expect(downloads.locator('.usage-figure')).toHaveText('None yet this month');
    await expect(downloads.locator('.usage-near')).toHaveCount(0);
    await expect(downloads).not.toContainText('The first download was counted');
  });

  test('a failed Check again says the estimate isn’t available, never the older figure', async ({ page }) => {
    // Read once, then every read fails (the page's one retry too).
    const asked = await withDownloads(page, [
      { downloads_month: 1.2 * GB, files_month: 140, counted_since: '2026-11-03' },
      'fail',
    ]);
    const downloads = row(page, 'Downloads this month');
    await expect(downloads.locator('.usage-figure')).toHaveText('About 1.2 GB of 5 GB');
    const check = page.getByRole('button', { name: 'Check again' });
    await check.click();
    // Check again waits for the estimate as well as the other figures.
    await expect(check).toHaveAttribute('aria-busy', 'true');
    await expect(downloads.locator('.usage-figure')).toHaveText('Not available just now', {
      timeout: 10_000,
    });
    await expect(downloads).not.toContainText('1.2 GB');
    await expect(check).not.toHaveAttribute('aria-busy');
    expect(asked.calls).toBeGreaterThanOrEqual(3);
    await expect(row(page, 'Database').locator('.usage-figure')).toHaveText('14 MB of 500 MB');
  });
});
