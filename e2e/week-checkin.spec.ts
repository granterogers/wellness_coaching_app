import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BACKEND, blockBackend, signIn } from './session';

// The coach's weekly check-in questions in Week's reflection (DECISIONS 2026-12-30): a 1–5 scale
// with its end words and a short answer, saved with the reflection (the answers upserted once the
// reflection is), offline too. Every call is routed; anything else is refused.

test.use({ serviceWorkers: 'block' });

const DAY_MS = 24 * 3600 * 1000;

/** 10:00 UTC on the latest Friday that has already passed. */
function lastFriday(): Date {
  const now = Date.now();
  const d = new Date(now);
  d.setUTCHours(10, 0, 0, 0);
  const iso = ((d.getUTCDay() + 6) % 7) + 1;
  let t = d.getTime() - ((iso - 5 + 7) % 7) * DAY_MS;
  if (t > now) t -= 7 * DAY_MS;
  return new Date(t);
}
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (day: string, n: number) => isoDate(new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY_MS));

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const QUESTIONS = [
  {
    id: 11,
    kind: 'scale',
    prompt: 'How well did you sleep this week?',
    low_label: 'Poorly',
    high_label: 'Very well',
  },
  { id: 12, kind: 'text', prompt: 'What got in the way of practising?', low_label: null, high_label: null },
];

interface Answer {
  question_id: number;
  scale: number | null;
  answer: string | null;
}

async function routeWeek(
  page: Page,
  now: Date,
  {
    questions = QUESTIONS,
    answers = [] as Answer[],
    offline,
  }: {
    questions?: typeof QUESTIONS;
    answers?: Answer[];
    offline?: { now: boolean };
  } = {},
) {
  const today = isoDate(now);
  const monday = plusDays(today, -4);
  const writes: { table: string; method: string; query: string; body: unknown }[] = [];
  let stored: { mood: number | null; text: string | null } | null = null;
  let held = answers;
  await blockBackend(page);
  await page.route(
    `${BACKEND}/rest/v1/profiles*`,
    json(200, { full_name: 'Ana López', timezone: 'Europe/London' }),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/week_items`, json(200, []));
  await page.route(
    `${BACKEND}/rest/v1/rpc/consistency`,
    json(200, [{ practised_days: 0, scheduled_days: 0 }]),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/supplement_days`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/completions*`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/rest_days*`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/checkin_questions*`, json(200, questions));
  const record = async (route: Route, table: string) => {
    const req = route.request();
    if (offline?.now) {
      await route.abort('internetdisconnected');
      return false;
    }
    writes.push({ table, method: req.method(), query: new URL(req.url()).search, body: req.postDataJSON() });
    return true;
  };
  await page.route(`${BACKEND}/rest/v1/reflections*`, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(200, stored ? [stored] : [])(route);
    if (!(await record(route, 'reflections'))) return;
    if (req.method() === 'DELETE') {
      stored = null;
      return route.fulfill({ status: 204 });
    }
    const body = req.postDataJSON() as { mood: number | null; text: string | null };
    if (req.method() === 'PATCH') {
      if (!stored) return json(200, [])(route);
      stored = { mood: body.mood, text: body.text };
      return json(200, [{ id: 1 }])(route);
    }
    stored = { mood: body.mood, text: body.text };
    await route.fulfill({ status: 201 });
  });
  await page.route(`${BACKEND}/rest/v1/checkin_answers*`, async (route) => {
    const req = route.request();
    const answer = (a: Answer, i: number) => {
      const q = questions.find((x) => x.id === a.question_id);
      return {
        id: i + 1,
        week_start: monday,
        kind: q?.kind,
        prompt: q?.prompt,
        low_label: q?.low_label,
        high_label: q?.high_label,
        ...a,
      };
    };
    if (req.method() === 'GET') return json(200, held.map(answer))(route);
    if (!(await record(route, 'checkin_answers'))) return;
    if (req.method() === 'POST') {
      const rows = req.postDataJSON() as Answer[];
      held = [...held.filter((h) => !rows.some((r) => r.question_id === h.question_id)), ...rows];
      return route.fulfill({ status: 201 });
    }
    // A removal names its questions: question_id=in.(…).
    const gone = /question_id=in\.\(([\d,]+)\)/.exec(decodeURIComponent(new URL(req.url()).search))?.[1];
    const ids = (gone ?? '').split(',').map(Number);
    held = held.filter((h) => !ids.includes(h.question_id));
    await route.fulfill({ status: 204 });
  });
  return { monday, writes };
}

test.describe('Week check-in questions @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('the coach’s questions are answered with the reflection and saved once', async ({ page }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    const { monday, writes } = await routeWeek(page, friday);
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    const questions = form.getByRole('group', { name: 'Your coach’s questions' });
    await expect(questions).toBeVisible();

    const sleep = questions.getByRole('group', { name: 'How well did you sleep this week?' });
    await expect(sleep.getByText('1 · Poorly')).toBeVisible();
    await expect(sleep.getByText('5 · Very well')).toBeVisible();
    const save = form.getByRole('button', { name: 'Save reflection' });
    await expect(save).toBeDisabled();
    // An answer alone is enough to save.
    await sleep.getByRole('button', { name: '4 of 5' }).click();
    await expect(sleep.getByRole('button', { name: '4 of 5' })).toHaveAttribute('aria-pressed', 'true');
    await expect(save).toBeEnabled();
    await questions.getByLabel('What got in the way of practising?').fill('  Late nights.  ');
    await form.getByLabel('Your reflection').fill('A steadier week.');

    const axe = await new AxeBuilder({ page })
      .include('.week-reflection')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations).toEqual([]);

    await save.click();
    await expect
      .poll(() => writes.map((w) => `${w.table} ${w.method}`))
      .toEqual(['reflections PATCH', 'reflections POST', 'checkin_answers POST']);
    const upsert = writes[2];
    expect(upsert?.query).toContain('on_conflict=client_id%2Cweek_start%2Cquestion_id');
    expect(upsert?.body).toEqual([
      expect.objectContaining({ week_start: monday, question_id: 11, scale: 4, answer: null }),
      expect.objectContaining({ week_start: monday, question_id: 12, scale: null, answer: 'Late nights.' }),
    ]);
    await expect(form.getByRole('status')).toHaveText('Saved');
    await expect(form.getByRole('button', { name: 'Update reflection' })).toBeDisabled();
  });

  test('saved answers fill the form, and taking one back clears it', async ({ page }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    const { writes } = await routeWeek(page, friday, {
      answers: [{ question_id: 11, scale: 2, answer: null }],
    });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    const two = form.getByRole('button', { name: '2 of 5' });
    await expect(two).toHaveAttribute('aria-pressed', 'true');
    // Answers saved, no reflection: the button says Update.
    const update = form.getByRole('button', { name: 'Update reflection' });
    await expect(update).toBeDisabled();
    await two.click();
    await expect(two).toHaveAttribute('aria-pressed', 'false');
    await form.getByLabel('What got in the way of practising?').fill('Travel');
    await update.click();
    // No mood and no words: no reflection row; the answer given upserted, the one taken back removed.
    await expect
      .poll(() => writes.map((w) => `${w.table} ${w.method}`))
      .toEqual(['reflections DELETE', 'checkin_answers POST', 'checkin_answers DELETE']);
    expect(writes[2]?.query).toContain('question_id=in.%2811%29');
    await expect(form.getByRole('status')).toHaveText('Saved');
  });

  test('without questions the reflection is as it always was', async ({ page }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    const { writes } = await routeWeek(page, friday, { questions: [] });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    await expect(form.getByLabel('Your reflection')).toBeVisible();
    await expect(form.getByRole('group', { name: 'Your coach’s questions' })).toHaveCount(0);
    await form.getByLabel('Your reflection').fill('Calm.');
    await form.getByRole('button', { name: 'Save reflection' }).click();
    await expect
      .poll(() => writes.map((w) => `${w.table} ${w.method}`))
      .toEqual(['reflections PATCH', 'reflections POST']);
  });

  test('in Spanish, the scale reads in Spanish and the coach’s words stay as written', async ({ page }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    await routeWeek(page, friday, {
      questions: [
        {
          id: 21,
          kind: 'scale',
          prompt: '¿Cuánta energía has tenido?',
          low_label: 'Muy poca',
          high_label: 'Mucha',
        },
      ],
    });
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await page.goto('/week');
    const group = page.getByRole('group', { name: 'Las preguntas de tu coach' });
    await expect(group.getByRole('button', { name: '1 de 5: Muy poca' })).toBeVisible();
    await expect(group.getByRole('button', { name: '5 de 5: Mucha' })).toBeVisible();
  });
});

test.describe('Week check-in questions offline', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('answers saved offline are kept on the device and sent when back online', async ({ page }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    const offline = { now: false };
    const { writes } = await routeWeek(page, friday, { offline });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    await expect(form.getByRole('group', { name: 'Your coach’s questions' })).toBeVisible();

    offline.now = true;
    await form.getByRole('button', { name: '5 of 5: Very well' }).click();
    await form.getByRole('button', { name: 'Save reflection' }).click();
    await expect(form.getByRole('status')).toHaveText('Saved on this device');
    expect(writes).toEqual([]);

    offline.now = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect
      .poll(() => writes.map((w) => `${w.table} ${w.method}`))
      .toEqual(['reflections DELETE', 'checkin_answers POST']);
    await expect(form.getByRole('status')).toHaveText('Saved');
  });
});
