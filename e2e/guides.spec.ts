import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, signIn } from './session';

// Guided practices on Today (DECISIONS 2026-12-26): the card opens the practice and the round tick
// logs it (option B); day or night is said in words; Start opens it with its pacer running; the
// sheet shows the drawing, why it helps and the research; a recording downloads once through
// practice-audio-url and plays from the device after that. Every call is routed.

test.use({ serviceWorkers: 'block' });

const ZONE = 'Europe/London';
const COACH = '00000000-0000-4000-8000-0000000000c1';
const NIDRA_FILE = `${COACH}/00000000-0000-4000-8000-0000000000a1.mp3`;

const item = (id: string, over: Record<string, unknown>) => ({
  item_id: id,
  programme_id: 'p1',
  practice_id: `pr-${id}`,
  type: 'breathwork',
  title_en: 'Box breathing',
  title_es: 'Respiración cuadrada',
  instructions_en: 'Breathe in for four, hold for four.',
  instructions_es: 'Inhala en cuatro, sostén en cuatro.',
  duration_min: 2,
  media_url: null,
  time_of_day: 'morning',
  sort_order: 1,
  cadence: 'daily',
  status: null,
  rest_day: false,
  ...over,
});

const ITEMS = [
  item('box', {}),
  item('nidra', {
    type: 'meditation',
    title_en: 'Yoga Nidra',
    title_es: 'Yoga Nidra',
    instructions_en: 'Lie down and listen.',
    duration_min: 20,
    time_of_day: 'evening',
    sort_order: 2,
  }),
  item('walk', { type: 'mobility', title_en: 'Easy walk', duration_min: 15, sort_order: 3 }),
];

const GUIDES = [
  {
    id: 'pr-box',
    illustration: 'box-breathing',
    daypart: 'day',
    timer: 'breath',
    breath_pattern: [4, 4, 4, 4],
    benefits_en: 'Slow, even breathing can steady the heart rate.',
    benefits_es: 'Respirar lento y parejo puede calmar el ritmo cardiaco.',
    research: [{ title: 'Slow breathing and the heart', url: 'https://example.test/study' }],
    audio_path: null,
  },
  {
    id: 'pr-nidra',
    illustration: 'lying-rest',
    daypart: 'night',
    timer: null,
    breath_pattern: null,
    benefits_en: '',
    benefits_es: '',
    research: [],
    audio_path: NIDRA_FILE,
  },
  {
    id: 'pr-walk',
    illustration: null,
    daypart: null,
    timer: null,
    breath_pattern: null,
    benefits_en: '',
    benefits_es: '',
    research: [],
    audio_path: null,
  },
];

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function routeToday(page: Page, { guides = true }: { guides?: boolean } = {}) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date());
  const asked = { signs: 0, downloads: 0, ticks: 0 };
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, json(200, { full_name: 'Ana López', timezone: ZONE }));
  await page.route(`${BACKEND}/rest/v1/programmes*`, json(200, [{ starts_on: today, ends_on: today }]));
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, json(200, ITEMS));
  if (guides) await page.route(`${BACKEND}/rest/v1/practices*`, json(200, GUIDES));
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, async (route) => {
    asked.ticks += 1;
    await json(200, {})(route);
  });
  await page.route(`${BACKEND}/rest/v1/completions*`, json(200, { id: 1 }));
  await page.route(`${BACKEND}/rest/v1/feedback*`, json(200, {}));
  await page.route(`${BACKEND}/functions/v1/practice-audio-url`, async (route) => {
    asked.signs += 1;
    expect(route.request().postDataJSON()).toEqual({ practice_id: 'pr-nidra' });
    await json(200, {
      path: `/storage/v1/object/sign/practice-audio/${NIDRA_FILE}?token=t`,
      expires_in: 600,
    })(route);
  });
  await page.route(`${BACKEND}/storage/v1/object/sign/practice-audio/**`, async (route) => {
    asked.downloads += 1;
    await route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.alloc(2048, 1) });
  });
  return asked;
}

const practice = (page: Page, title: string) => page.locator('.practice', { hasText: title });

test.describe('guided practices @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('the card says day or night in words, opens the practice, and the tick only logs it', async ({
    page,
  }) => {
    const asked = await routeToday(page);
    await page.goto('/today');
    await expect(practice(page, 'Box breathing')).toContainText('Daytime');
    await expect(practice(page, 'Yoga Nidra')).toContainText('Night-time');
    await expect(practice(page, 'Easy walk')).not.toContainText(/Daytime|Night-time/);
    await expect(practice(page, 'Yoga Nidra').locator('[data-daypart="night"] svg')).toBeVisible();
    // Something to start only where there is something to start.
    await expect(page.getByRole('button', { name: 'Start Box breathing' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start Yoga Nidra' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start Easy walk' })).toHaveCount(0);

    // A tap on the card opens it: the drawing, why it helps, and the research.
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(sheet.locator('[data-illustration="box-breathing"]')).toBeVisible();
    await expect(sheet.getByRole('region', { name: 'Why it helps' })).toContainText(
      'Slow, even breathing can steady the heart rate.',
    );
    const study = sheet.getByRole('link', { name: 'Slow breathing and the heart (opens in a new tab)' });
    await expect(study).toHaveAttribute('href', 'https://example.test/study');
    await expect(study).toHaveAttribute('target', '_blank');
    // Opened, not started: the pacer waits.
    await expect(sheet.getByText('Breathe in 4 · Hold 4 · Breathe out 4 · Hold 4')).toBeVisible();
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();
    expect(asked.ticks).toBe(0);

    // The tick logs it without opening it.
    const tick = page.getByRole('button', { name: 'Done: Easy walk' });
    await tick.click();
    await expect(tick).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog', { name: 'How do you feel?' })).toBeVisible();
    expect(asked.ticks).toBe(1);
  });

  test('Start opens a breathing practice with its pacer already running', async ({ page }) => {
    await routeToday(page);
    await page.goto('/today');
    await page.getByRole('button', { name: 'Start Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(sheet.getByText('Breathe in', { exact: true })).toBeVisible();
    await expect(sheet.getByText('Breath 1 of 7')).toBeVisible();
    await expect(sheet.getByText('Hold', { exact: true })).toBeVisible({ timeout: 6000 });
    await sheet.getByRole('button', { name: 'Pause' }).click();
    await expect(sheet.getByRole('button', { name: /Carry on/ })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Start again' })).toBeVisible();
  });

  test('a recording downloads once, then plays from this device', async ({ page }) => {
    const asked = await routeToday(page);
    await page.goto('/today');
    await page.locator('.practice-open', { hasText: 'Yoga Nidra' }).click();
    const sheet = page.getByRole('dialog', { name: 'Yoga Nidra' });
    await expect(sheet.locator('[data-illustration="lying-rest"]')).toBeVisible();
    await sheet.getByRole('button', { name: 'Listen: Yoga Nidra' }).click();
    const audio = sheet.locator('audio');
    await expect(audio).toHaveAttribute('src', /^blob:/);
    expect(asked).toMatchObject({ signs: 1, downloads: 1 });
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();

    // Start: the same recording, from the device, with no new link and no new download.
    await page.getByRole('button', { name: 'Start Yoga Nidra' }).click();
    await expect(page.getByRole('dialog', { name: 'Yoga Nidra' }).locator('audio')).toHaveAttribute(
      'src',
      /^blob:/,
    );
    expect(asked).toMatchObject({ signs: 1, downloads: 1 });
  });

  test("when the guides can't be read, Today still shows every practice, words only", async ({ page }) => {
    await routeToday(page, { guides: false });
    await page.goto('/today');
    await expect(practice(page, 'Box breathing')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Done: Yoga Nidra' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Start / })).toHaveCount(0);
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(sheet).toContainText('Breathe in for four, hold for four.');
    await expect(sheet.locator('.illustration')).toHaveCount(0);
  });
});
