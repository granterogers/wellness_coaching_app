import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  COACH_ID,
  coachSession,
  json,
  noSeriousAxeViolations,
  openSignedIn,
  routeCoach,
  type Factor,
} from './coach';
import { BACKEND } from './session';

// The coach sets a practice's guide (DECISIONS 2026-12-26): a drawing, the best time of day, a
// timer (the breathing guide with its four counts), why it helps in each language, the studies
// behind it and a recording. The recording goes up before the practice names it; the old file goes
// once the save is kept, and a new one goes again if the save fails. Who may write what is RLS's
// and the bucket's business (pgTAP 058); here the page's side of it, over routed answers.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const SILENCE_PATH = fileURLToPath(new URL('./fixtures/silence.mp3', import.meta.url));
const SILENCE = readFileSync(SILENCE_PATH);
// Three seconds of silence as AAC in an MP4 box (made with ffmpeg; its first bytes say `ftypM4A `).
const SILENCE_M4A_PATH = fileURLToPath(new URL('./fixtures/silence.m4a', import.meta.url));
const OLD = `${COACH_ID}/11111111-1111-4111-8111-111111111111.mp3`;
const AUDIO_PATH = new RegExp(`^${COACH_ID}/[0-9a-f-]{36}\\.mp3$`);

type Row = Record<string, unknown> & { id: string };

const base = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  type: 'meditation',
  title_en: 'Yoga Nidra',
  title_es: 'Yoga Nidra',
  instructions_en: '',
  instructions_es: '',
  duration_min: 20,
  media_url: null,
  is_template: false,
  archived_at: null,
  illustration: null,
  daypart: null,
  timer: null,
  breath_pattern: null,
  benefits_en: '',
  benefits_es: '',
  research: [],
  audio_path: null,
  programme_items: [],
  ...over,
});

/**
 * Routes `practices` and the practice-audio bucket. `saves` answers each practice write in turn (a
 * status, or `lost`: written, then the answer lost), `uploads` each upload (a status, or `duplicate`:
 * Storage's answer when the file is there already); every request is recorded in order, as `what`.
 */
async function open(
  page: Page,
  path: string,
  {
    rows = [] as Row[],
    saves = [] as (number | 'lost')[],
    uploads = [] as (number | 'duplicate')[],
    signs = [] as number[],
  } = {},
) {
  const state = {
    rows: rows.map((r) => ({ ...r })),
    log: [] as { what: string; body?: unknown; path?: string }[],
    saves: [...saves],
    uploads: [...uploads],
    signs: [...signs],
  };
  await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/practices*`, async (route) => {
    const req = route.request();
    const method = req.method();
    const id = new URL(req.url()).searchParams.get('id')?.replace('eq.', '');
    if (method === 'GET') {
      await json(200, id ? state.rows.filter((r) => r.id === id) : state.rows)(route);
      return;
    }
    const body = method === 'DELETE' ? null : (req.postDataJSON() as Row);
    state.log.push(body ? { what: method, body } : { what: method });
    const status = state.saves.shift() ?? 200;
    if (method === 'DELETE' || body === null) {
      const before = state.rows.length;
      state.rows = state.rows.filter((r) => r.id !== id);
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-expose-headers': 'content-range',
          'content-range': `*/${String(before - state.rows.length)}`,
        },
      });
      return;
    }
    if (status !== 200 && status !== 'lost') {
      await json(status, { code: '42501', message: 'refused' })(route);
      return;
    }
    if (method === 'POST') {
      state.rows.push(base(body.id, body));
      if (status === 'lost') await route.abort('failed');
      else await route.fulfill({ status: 201, body: '' });
      return;
    }
    const target = state.rows.find((r) => r.id === id);
    if (target) Object.assign(target, body);
    if (status === 'lost') {
      await route.abort('failed');
      return;
    }
    await route.fulfill({
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'content-range',
        'content-range': `*/${target ? '1' : '0'}`,
      },
    });
  });
  await page.route(`${BACKEND}/storage/v1/object/practice-audio**`, async (route) => {
    const req = route.request();
    if (req.method() === 'DELETE') {
      const { prefixes } = req.postDataJSON() as { prefixes: string[] };
      for (const p of prefixes) state.log.push({ what: 'remove', path: p });
      await json(200, [])(route);
      return;
    }
    const file = decodeURIComponent(
      new URL(req.url()).pathname.replace('/storage/v1/object/practice-audio/', ''),
    );
    state.log.push({ what: 'upload', path: file });
    const status = state.uploads.shift() ?? 200;
    if (status === 'duplicate') {
      await json(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })(
        route,
      );
      return;
    }
    await json(
      status,
      status === 200 ? { Key: `practice-audio/${file}`, Id: 'x' } : { message: 'failed' },
    )(route);
  });
  await page.route(`${BACKEND}/storage/v1/object/sign/practice-audio/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const file = new URL(req.url()).pathname.replace('/storage/v1/object/sign/practice-audio/', '');
      state.log.push({ what: 'sign', path: decodeURIComponent(file) });
      const status = state.signs.shift() ?? 200;
      if (status !== 200) {
        await json(status, { statusCode: String(status), error: 'Error', message: 'failed' })(route);
        return;
      }
      await json(200, { signedURL: `/object/sign/practice-audio/${file}?token=t` })(route);
      return;
    }
    await route.fulfill({ status: 200, contentType: 'audio/mpeg', body: SILENCE });
  });
  await openSignedIn(page, coachSession('aal2', FACTORS), path);
  return state;
}

const recording = (page: Page) => page.getByRole('group', { name: 'Recording' });

/**
 * The browser never answers when asked a chosen file's length (a slow or stalled device): the page
 * waits for it, then takes the file unread. Stored recordings still play.
 */
async function stallLengthChecks(page: Page) {
  await page.addInitScript(() => {
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    if (!src) return;
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      ...src,
      set(this: HTMLMediaElement, value: string) {
        if (value.startsWith('blob:')) return;
        src.set?.call(this, value);
      },
    });
  });
}

async function choose(page: Page, files: string | { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser');
  await recording(page)
    .getByRole('button', { name: /Choose (a recording|another)/ })
    .click();
  await (await chooser).setFiles(files);
}

test.describe('a practice’s guide', () => {
  test('@core sets every part of the guide on a new practice, the recording uploaded first', async ({
    page,
  }) => {
    const state = await open(page, '/coach/library/new');
    await page.getByLabel('Type').selectOption('breathwork');
    await page.getByLabel('Length in minutes').fill('5');
    await page.getByRole('group', { name: 'English' }).getByLabel('Title').fill('4-7-8 breath');
    await page.getByRole('group', { name: 'Español' }).getByLabel('Title').fill('Respiración 4-7-8');
    await page.getByRole('group', { name: 'English' }).getByLabel('Why it helps').fill(' Slows the breath. ');
    await page
      .getByRole('group', { name: 'Español' })
      .getByLabel('Why it helps')
      .fill('Calma la respiración.');

    await page.getByRole('radio', { name: 'Box breathing' }).check();
    await page.getByRole('radio', { name: 'Night-time' }).check();
    // No pattern until the breathing guide is chosen.
    await expect(page.getByRole('group', { name: 'Breathing pattern' })).toHaveCount(0);
    await page.getByRole('radio', { name: 'Breathing guide' }).check();
    const pattern = page.getByRole('group', { name: 'Breathing pattern' });
    await expect(pattern.getByLabel('Breathe in')).toHaveValue('4');
    await pattern.getByLabel('Hold after breathing in').fill('7');
    await pattern.getByLabel('Breathe out').fill('0');

    await page.getByRole('button', { name: 'Add a study' }).click();
    await expect(page.getByLabel('Study 1: title')).toBeFocused();
    await page.getByLabel('Study 1: title').fill('A randomised trial');
    await page.getByLabel('Study 1: link').fill('http://example.com/trial');

    await choose(page, SILENCE_PATH);
    await expect(recording(page).getByRole('status')).toContainText(
      /^New: silence\.mp3 \((0:03, )?under 0\.1 MB\)\. It uploads when you save\.$/,
    );

    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(
      page.getByText(
        'Each count a whole number of seconds: breathing in and out from 1 to 20, holds from 0 to 20.',
      ),
    ).toBeVisible();
    await expect(page.getByText('A link starting with https://, with no spaces.')).toBeVisible();
    await noSeriousAxeViolations(page);
    expect(state.log).toEqual([]);

    await pattern.getByLabel('Breathe out').fill('8');
    await page.getByLabel('Study 1: link').fill('https://example.com/trial');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'POST']);
    const uploaded = state.log[0]?.path ?? '';
    expect(uploaded).toMatch(AUDIO_PATH);
    expect(state.log[1]?.body).toMatchObject({
      coach_id: COACH_ID,
      illustration: 'box-breathing',
      daypart: 'night',
      timer: 'breath',
      breath_pattern: [4, 7, 8, 4],
      benefits_en: 'Slows the breath.',
      benefits_es: 'Calma la respiración.',
      research: [{ title: 'A randomised trial', url: 'https://example.com/trial' }],
      audio_path: uploaded,
    });
  });

  test('a stored recording is heard, replaced (the old file goes after the save) or removed', async ({
    page,
  }) => {
    const state = await open(page, '/coach/library/p-nidra', {
      rows: [base('p-nidra', { audio_path: OLD })],
    });
    await expect(recording(page).getByRole('status')).toHaveText('A recording is attached.');
    await recording(page).getByRole('button', { name: 'Listen' }).click();
    await expect(recording(page).getByRole('button', { name: 'Pause' })).toBeVisible();
    expect(state.log).toEqual([{ what: 'sign', path: OLD }]);
    state.log.length = 0;

    await choose(page, SILENCE_PATH);
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'PATCH', 'remove']);
    const uploaded = state.log[0]?.path ?? '';
    expect(state.log[1]?.body).toMatchObject({ audio_path: uploaded });
    expect(state.log[2]?.path).toBe(OLD);

    state.log.length = 0;
    await page.goto('/coach/library/p-nidra');
    await recording(page).getByRole('button', { name: 'Remove recording' }).click();
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log).toEqual([
      { what: 'PATCH', body: expect.objectContaining({ audio_path: null }) as unknown },
      { what: 'remove', path: uploaded },
    ]);
  });

  test('a save that fails after the upload takes the new file away again, and keeps the old one', async ({
    page,
  }) => {
    const state = await open(page, '/coach/library/p-nidra', {
      rows: [base('p-nidra', { audio_path: OLD })],
      saves: [500],
    });
    await choose(page, SILENCE_PATH);
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toHaveText(
      'Not saved. Try again in a moment.',
    );
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'PATCH', 'remove']);
    expect(state.log[2]?.path).toBe(state.log[0]?.path);
    expect(state.log[2]?.path).not.toBe(OLD);
  });

  test('a save whose answer was lost keeps the new file the practice now names, and a retry finishes', async ({
    page,
  }) => {
    const state = await open(page, '/coach/library/p-nidra', {
      rows: [base('p-nidra', { audio_path: OLD })],
      saves: ['lost'],
      uploads: [200, 'duplicate'],
    });
    await choose(page, SILENCE_PATH);
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByText('Not saved. Check the connection and try again.')).toBeVisible();
    // Written, answer lost: the practice names the new file, so it stays, and so does the old one.
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'PATCH']);
    const uploaded = state.log[0]?.path ?? '';
    expect(state.rows[0]?.audio_path).toBe(uploaded);

    // The retry sends the same file to the same path (Storage says it is there), saves, and only
    // then lets the old file go.
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'PATCH', 'upload', 'PATCH', 'remove']);
    expect(state.log[2]?.path).toBe(uploaded);
    expect(state.log[3]?.body).toMatchObject({ audio_path: uploaded });
    expect(state.log[4]?.path).toBe(OLD);
  });

  test('after a lost answer, removing the recording takes both files away once saved', async ({ page }) => {
    const state = await open(page, '/coach/library/p-nidra', {
      rows: [base('p-nidra', { audio_path: OLD })],
      saves: ['lost'],
    });
    await choose(page, SILENCE_PATH);
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByText('Not saved. Check the connection and try again.')).toBeVisible();
    const uploaded = state.log[0]?.path ?? '';
    await recording(page).getByRole('button', { name: 'Remove recording' }).click();
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'PATCH', 'PATCH', 'remove', 'remove']);
    expect(state.log[2]?.body).toMatchObject({ audio_path: null });
    expect(
      state.log
        .slice(3)
        .map((l) => l.path)
        .sort(),
    ).toEqual([OLD, uploaded].sort());
  });

  test('Listen asks for a fresh link after one fails', async ({ page }) => {
    const state = await open(page, '/coach/library/p-nidra', {
      rows: [base('p-nidra', { audio_path: OLD })],
      signs: [500],
    });
    await recording(page).getByRole('button', { name: 'Listen' }).click();
    await expect(recording(page).getByText('It didn’t play. Try again in a moment.')).toBeVisible();
    await recording(page).getByRole('button', { name: 'Listen' }).click();
    await expect(recording(page).getByRole('button', { name: 'Pause' })).toBeVisible();
    expect(state.log).toEqual([
      { what: 'sign', path: OLD },
      { what: 'sign', path: OLD },
    ]);
  });

  test('a new choice can be dropped to keep the current recording', async ({ page }) => {
    const state = await open(page, '/coach/library/p-nidra', {
      rows: [base('p-nidra', { audio_path: OLD })],
    });
    await choose(page, SILENCE_PATH);
    await recording(page).getByRole('button', { name: 'Keep the current recording' }).click();
    await expect(recording(page).getByRole('status')).toHaveText('A recording is attached.');
    await expect(recording(page).getByRole('button', { name: 'Keep the current recording' })).toHaveCount(0);
    expect(state.log).toEqual([]);
  });

  test('deleting a practice takes its recording with it', async ({ page }) => {
    const state = await open(page, '/coach/library/p-nidra', {
      rows: [base('p-nidra', { audio_path: OLD })],
    });
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log).toEqual([{ what: 'DELETE' }, { what: 'remove', path: OLD }]);
  });

  test('removing a study moves focus to the row in its place, or to Add a study', async ({ page }) => {
    await open(page, '/coach/library/p-nidra', {
      rows: [
        base('p-nidra', {
          research: [
            { title: 'One', url: 'https://example.com/1' },
            { title: 'Two', url: 'https://example.com/2' },
          ],
        }),
      ],
    });
    await page.getByRole('button', { name: 'Remove study 1' }).click();
    await expect(page.getByLabel('Study 1: title')).toBeFocused();
    await expect(page.getByLabel('Study 1: title')).toHaveValue('Two');
    await page.getByRole('button', { name: 'Remove study 1' }).click();
    await expect(page.getByRole('button', { name: 'Add a study' })).toBeFocused();
  });

  test('an upload that fails saves nothing and says why', async ({ page }) => {
    const state = await open(page, '/coach/library/p-nidra', { rows: [base('p-nidra')], uploads: [500] });
    await choose(page, SILENCE_PATH);
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(
      page.getByText('Not saved: the recording didn’t upload. Check the connection and try again.'),
    ).toBeVisible();
    expect(state.log.map((l) => l.what)).toEqual(['upload']);
  });

  test('a file that isn’t MP3 or M4A is turned away before anything is sent', async ({ page }) => {
    const state = await open(page, '/coach/library/p-nidra', { rows: [base('p-nidra')] });
    await choose(page, { name: 'notes.wav', mimeType: 'audio/wav', buffer: Buffer.from('RIFF') });
    await expect(recording(page).getByText('That file isn’t MP3 or M4A.')).toBeVisible();
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');
    expect(state.log).toEqual([]);
  });

  test('a file named .mp3 that isn’t audio is turned away before anything is sent', async ({ page }) => {
    const state = await open(page, '/coach/library/p-nidra', { rows: [base('p-nidra')] });
    await choose(page, { name: 'notes.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not audio\n') });
    await expect(
      recording(page).getByText('That file can’t be played as audio. Choose an MP3 or M4A recording.'),
    ).toBeVisible();
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');
    expect(state.log).toEqual([]);

    // A real recording afterwards is taken, with its length.
    await choose(page, SILENCE_PATH);
    await expect(recording(page).getByRole('status')).toHaveText(
      'New: silence.mp3 (0:03, under 0.1 MB). It uploads when you save.',
    );
    await expect(recording(page).getByRole('alert')).toHaveText('');
  });

  test('an M4A recording is taken, timed and uploaded as .m4a', async ({ page }) => {
    const state = await open(page, '/coach/library/p-nidra', { rows: [base('p-nidra')] });
    await choose(page, SILENCE_M4A_PATH);
    await expect(recording(page).getByRole('status')).toHaveText(
      'New: silence.m4a (0:03, under 0.1 MB). It uploads when you save.',
    );
    await expect(recording(page).getByRole('alert')).toHaveText('');
    expect(state.log).toEqual([]);

    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'PATCH']);
    const uploaded = state.log[0]?.path ?? '';
    expect(uploaded).toMatch(new RegExp(`^${COACH_ID}/[0-9a-f-]{36}\\.m4a$`));
    expect(state.log[1]?.body).toMatchObject({ audio_path: uploaded });
  });

  test('Remove while a new file is still being checked: that file never lands', async ({ page }) => {
    await stallLengthChecks(page);
    const state = await open(page, '/coach/library/p-nidra', {
      rows: [base('p-nidra', { audio_path: OLD })],
    });
    await page.clock.install();
    await choose(page, SILENCE_PATH);
    // Still being checked: the save waits for it.
    const save = page.getByRole('button', { name: 'Save practice' });
    await expect(save).toBeDisabled();
    await expect(recording(page).getByRole('status')).toHaveText('A recording is attached.');

    await recording(page).getByRole('button', { name: 'Remove recording' }).click();
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');
    await expect(save).toBeEnabled();
    // The check's time runs out after the Remove: the file it was checking is dropped, not taken.
    await page.clock.fastForward(8_000);
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');
    await expect(recording(page).getByRole('button', { name: 'Remove recording' })).toHaveCount(0);

    await save.click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log).toEqual([
      { what: 'PATCH', body: expect.objectContaining({ audio_path: null }) as unknown },
      { what: 'remove', path: OLD },
    ]);
  });

  test('a file whose length the browser never reads is taken after 8 seconds, unread', async ({ page }) => {
    await stallLengthChecks(page);
    const state = await open(page, '/coach/library/p-nidra', { rows: [base('p-nidra')] });
    await page.clock.install();
    await choose(page, SILENCE_PATH);
    const save = page.getByRole('button', { name: 'Save practice' });
    await expect(save).toBeDisabled();
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');

    await page.clock.fastForward(7_000);
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');
    await page.clock.fastForward(1_000);
    // Its first bytes are audio, so a slow device doesn't turn it away; it's shown without a length.
    await expect(recording(page).getByRole('status')).toHaveText(
      'New: silence.mp3 (under 0.1 MB). It uploads when you save.',
    );
    await expect(recording(page).getByRole('alert')).toHaveText('');
    await expect(save).toBeEnabled();

    await save.click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'PATCH']);
    expect(state.log[0]?.path).toMatch(AUDIO_PATH);
  });

  test('in Spanish, the guide in the coach’s language', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await open(page, '/coach/library/p-nidra', {
      rows: [base('p-nidra', { timer: 'breath', breath_pattern: [4, 4, 4, 4], daypart: 'night' })],
    });
    await expect(page.getByRole('radio', { name: 'De noche' })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Guía de respiración' })).toBeChecked();
    await expect(
      page.getByRole('group', { name: 'Ritmo de respiración' }).getByLabel('Inhala', { exact: true }),
    ).toHaveValue('4');
    await expect(page.getByRole('button', { name: 'Elegir una grabación' })).toBeVisible();
  });
});
