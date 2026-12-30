import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BACKEND, blockBackend, signIn } from './session';

// The coach's weekly check-in questions in Week's reflection (DECISIONS 2026-12-30): a 1–5 scale
// (radios) with its end words and a short answer, saved with the reflection (each answer that
// changed sent on its own once the reflection is, or alone when only answers changed), offline too.
// Every call is routed; anything else is refused.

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
  /** The words it answered, when the question read differently then. */
  prompt?: string;
}

async function routeWeek(
  page: Page,
  now: Date,
  {
    questions = QUESTIONS,
    answers = [] as Answer[],
    reflection = null,
    refuse = [],
    offline,
  }: {
    questions?: typeof QUESTIONS;
    answers?: Answer[];
    reflection?: { mood: number | null; text: string | null } | null;
    /** Questions whose answers the database refuses (the coach changed them meanwhile). */
    refuse?: number[];
    offline?: { now: boolean };
  } = {},
) {
  const today = isoDate(now);
  const monday = plusDays(today, -4);
  const writes: { table: string; method: string; query: string; body: unknown }[] = [];
  let stored = reflection;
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
    writes.push({
      table,
      method: req.method(),
      query: decodeURIComponent(new URL(req.url()).search),
      body: req.postDataJSON(),
    });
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
        low_label: q?.low_label,
        high_label: q?.high_label,
        ...a,
        prompt: a.prompt ?? q?.prompt,
      };
    };
    if (req.method() === 'GET') return json(200, held.map(answer))(route);
    if (!(await record(route, 'checkin_answers'))) return;
    if (req.method() === 'POST') {
      // One answer at a time.
      const row = req.postDataJSON() as Answer;
      if (refuse.includes(row.question_id))
        return json(400, { code: '23514', message: 'that question isn\u2019t yours to answer' })(route);
      held = [...held.filter((h) => h.question_id !== row.question_id), row];
      return route.fulfill({ status: 201 });
    }
    // A removal names its question: question_id=eq.N.
    const gone = Number(/question_id=eq\.(\d+)/.exec(decodeURIComponent(new URL(req.url()).search))?.[1]);
    held = held.filter((h) => h.question_id !== gone);
    await route.fulfill({ status: 204 });
  });
  return { monday, writes };
}

const said = (writes: { table: string; method: string }[]) => writes.map((w) => `${w.table} ${w.method}`);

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
    await expect(sleep.getByText(/^1\s·\sPoorly$/)).toBeVisible();
    await expect(sleep.getByText(/^5\s·\sVery well$/)).toBeVisible();
    const save = form.getByRole('button', { name: 'Save reflection' });
    await expect(save).toBeDisabled();
    // One choice of five: radios, the arrow keys moving the choice; Clear only once there is one.
    await expect(sleep.getByRole('radio')).toHaveCount(5);
    await expect(sleep.getByRole('button', { name: 'Clear' })).toBeHidden();
    await sleep.getByRole('radio', { name: '3 of 5' }).check();
    await page.keyboard.press('ArrowRight');
    await expect(sleep.getByRole('radio', { name: '4 of 5' })).toBeChecked();
    await expect(sleep.getByRole('radio', { name: '3 of 5' })).not.toBeChecked();
    await expect(sleep.getByRole('button', { name: 'Clear' })).toBeVisible();
    // An answer alone is enough to save.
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
      .poll(() => said(writes))
      .toEqual(['reflections PATCH', 'reflections POST', 'checkin_answers POST', 'checkin_answers POST']);
    expect(writes[2]?.query).toContain('on_conflict=client_id,week_start,question_id');
    expect(writes[2]?.body).toEqual(
      expect.objectContaining({ week_start: monday, question_id: 11, scale: 4, answer: null }),
    );
    expect(writes[3]?.body).toEqual(
      expect.objectContaining({ week_start: monday, question_id: 12, scale: null, answer: 'Late nights.' }),
    );
    await expect(form.getByRole('status')).toHaveText('Saved');
    await expect(form.getByRole('button', { name: 'Update reflection' })).toBeDisabled();
  });

  test('saved answers fill the form; changing only answers sends only those', async ({ page }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    const { writes } = await routeWeek(page, friday, {
      answers: [{ question_id: 11, scale: 2, answer: null }],
    });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    const sleep = form.getByRole('group', { name: 'How well did you sleep this week?' });
    await expect(sleep.getByRole('radio', { name: '2 of 5' })).toBeChecked();
    // Answers saved, no reflection: the button says Update.
    const update = form.getByRole('button', { name: 'Update reflection' });
    await expect(update).toBeDisabled();
    await sleep.getByRole('button', { name: 'Clear' }).click();
    await expect(sleep.getByRole('radio', { name: '2 of 5' })).not.toBeChecked();
    await form.getByLabel('What got in the way of practising?').fill('Travel');
    await update.click();
    // The reflection is left alone; the answer taken back removed, the one given upserted.
    await expect.poll(() => said(writes)).toEqual(['checkin_answers DELETE', 'checkin_answers POST']);
    expect(writes[0]?.query).toContain('question_id=eq.11');
    await expect(form.getByRole('status')).toHaveText('Saved');
  });

  test('a week of answers alone can be cleared', async ({ page }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    const { writes } = await routeWeek(page, friday, {
      answers: [{ question_id: 11, scale: 5, answer: null }],
    });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    const sleep = form.getByRole('group', { name: 'How well did you sleep this week?' });
    await expect(sleep.getByRole('radio', { name: '5 of 5: Very well' })).toBeChecked();
    await sleep.getByRole('button', { name: 'Clear' }).click();
    await form.getByRole('button', { name: 'Update reflection' }).click();
    await expect.poll(() => said(writes)).toEqual(['checkin_answers DELETE']);
  });

  test('a reflection already saved is left alone when only an answer changes', async ({ page }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    const { writes } = await routeWeek(page, friday, {
      reflection: { mood: 4, text: 'Written on my phone.' },
      answers: [{ question_id: 11, scale: 2, answer: null }],
    });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    await expect(form.getByLabel('Your reflection')).toHaveValue('Written on my phone.');
    await form.getByRole('radio', { name: '3 of 5' }).check();
    await form.getByRole('button', { name: 'Update reflection' }).click();
    await expect.poll(() => said(writes)).toEqual(['checkin_answers POST']);
    await expect(form.getByRole('status')).toHaveText('Saved');
  });

  test('an answer to a question the coach has since reworded isn’t shown or sent back', async ({ page }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    const { writes } = await routeWeek(page, friday, {
      answers: [{ question_id: 11, scale: 2, answer: null, prompt: 'How did you sleep?' }],
    });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    const sleep = form.getByRole('group', { name: 'How well did you sleep this week?' });
    await expect(sleep.getByRole('radio', { name: '2 of 5' })).not.toBeChecked();
    await form.getByLabel('What got in the way of practising?').fill('Nothing much.');
    await form.getByRole('button', { name: 'Save reflection' }).click();
    await expect.poll(() => said(writes)).toEqual(['checkin_answers POST']);
    expect(writes[0]?.body).toEqual(expect.objectContaining({ question_id: 12 }));
  });

  test('an answer refused as its question changed meanwhile: the rest lands, said calmly', async ({
    page,
  }) => {
    const friday = lastFriday();
    await page.clock.install({ time: friday });
    const { writes } = await routeWeek(page, friday, { refuse: [12] });
    await page.goto('/week');
    const form = page.getByRole('region', { name: 'How was your week?' });
    await form.getByRole('radio', { name: '4 of 5' }).check();
    await form.getByLabel('What got in the way of practising?').fill('Late nights.');
    await form.getByLabel('Your reflection').fill('Better.');
    await form.getByRole('button', { name: 'Save reflection' }).click();
    await expect
      .poll(() => said(writes))
      .toEqual(['reflections PATCH', 'reflections POST', 'checkin_answers POST', 'checkin_answers POST']);
    await expect(
      page.getByText(
        'The rest is saved. Your coach changed a question meanwhile, so that answer wasn’t kept.',
      ),
    ).toBeVisible();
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
    await expect.poll(() => said(writes)).toEqual(['reflections PATCH', 'reflections POST']);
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
    await expect(group.getByRole('radio', { name: '1 de 5: Muy poca' })).toBeVisible();
    await expect(group.getByRole('radio', { name: '5 de 5: Mucha' })).toBeVisible();
    await group.getByRole('radio', { name: '5 de 5: Mucha' }).check();
    await expect(group.getByRole('button', { name: 'Borrar' })).toBeVisible();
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
    await form.getByRole('radio', { name: '5 of 5: Very well' }).check();
    await form.getByRole('button', { name: 'Save reflection' }).click();
    await expect(form.getByRole('status')).toHaveText('Saved on this device');
    expect(writes).toEqual([]);

    offline.now = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    // Only an answer changed: the reflection is left alone.
    await expect.poll(() => said(writes)).toEqual(['checkin_answers POST']);
    await expect(form.getByRole('status')).toHaveText('Saved');
  });
});
