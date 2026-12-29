import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';
import {
  COACH_ID,
  coachSession,
  json,
  noSeriousAxeViolations,
  openSignedIn,
  routeCoach,
  type Factor,
} from './coach';
import { GUIDES, routeGuided } from './guided';
import { BACKEND, signIn } from './session';

// Practice demo videos (DECISIONS 2026-12-29). The coach adds a clip in the practice editor; their
// browser makes it an H.264 + AAC MP4 with the real encoder (Mediabunny over WebCodecs), shows it,
// and uploads it to the practice-video bucket before the practice names it; the editor and Usage say
// how much of the 500 MB room is used. A client taps "Watch how" on the practice's sheet: the video
// comes once through practice-audio-url, plays in the sheet, and plays again offline from the
// device. Who may write or watch what is pgTAP 064's and the fuzz's business; here the page's side.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
// Two seconds of a test card and a tone, H.264 + AAC (made with ffmpeg, no metadata).
const DEMO_PATH = fileURLToPath(new URL('./fixtures/demo.mp4', import.meta.url));
const DEMO = readFileSync(DEMO_PATH);
// What this app's encoder made of demo.mp4 in Playwright's WebKit on Linux (H.264 Constrained Baseline
// level 1.2, 15 frames a second, AAC-LC at 48 kHz, as WebKit's GStreamer encoder writes it).
const WEBKIT_MADE = readFileSync(fileURLToPath(new URL('./fixtures/demo-webkit.mp4', import.meta.url)));
const MB = 1024 * 1024;
const OLD = `${COACH_ID}/22222222-2222-4222-8222-222222222222.mp4`;
const VIDEO_PATH = new RegExp(`^${COACH_ID}/[0-9a-f-]{36}\\.mp4$`);

type Row = Record<string, unknown> & { id: string };

const base = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  type: 'yoga',
  title_en: 'Sun salutation',
  title_es: 'Saludo al sol',
  instructions_en: '',
  instructions_es: '',
  duration_min: 10,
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
  video_path: null,
  programme_items: [],
  ...over,
});

const fulfilled204 = (route: Route, count: number) =>
  route.fulfill({
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'content-range',
      'content-range': `*/${String(count)}`,
    },
  });

/** Routes `practices`, the practice-video bucket and the room; records every write in order. */
async function openEditor(
  page: Page,
  path: string,
  { rows = [] as Row[], used = 100 * MB, allUsed = 300 * MB, uploads = [] as number[] } = {},
) {
  const state = {
    rows: rows.map((r) => ({ ...r })),
    log: [] as { what: string; body?: unknown; path?: string; type?: string; bytes?: Buffer }[],
    used,
    allUsed,
    uploads: [...uploads],
  };
  await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/rpc/practice_video_space*`, (route) =>
    json(200, {
      used_bytes: state.used,
      cap_bytes: 500 * MB,
      all_used_bytes: state.allUsed,
      all_cap_bytes: 850 * MB,
    })(route),
  );
  await page.route(`${BACKEND}/rest/v1/practices*`, async (route) => {
    const req = route.request();
    const method = req.method();
    const id = new URL(req.url()).searchParams.get('id')?.replace('eq.', '');
    if (method === 'GET') {
      await json(200, id ? state.rows.filter((r) => r.id === id) : state.rows)(route);
      return;
    }
    if (method === 'DELETE') {
      state.log.push({ what: 'DELETE' });
      const before = state.rows.length;
      state.rows = state.rows.filter((r) => r.id !== id);
      await fulfilled204(route, before - state.rows.length);
      return;
    }
    const body = req.postDataJSON() as Row;
    state.log.push({ what: method, body });
    if (method === 'POST') {
      state.rows.push(base(body.id, body));
      await route.fulfill({ status: 201, body: '' });
      return;
    }
    const target = state.rows.find((r) => r.id === id);
    if (target) Object.assign(target, body);
    await fulfilled204(route, target ? 1 : 0);
  });
  await page.route(`${BACKEND}/storage/v1/object/practice-video**`, async (route) => {
    const req = route.request();
    if (req.method() === 'DELETE') {
      const { prefixes } = req.postDataJSON() as { prefixes: string[] };
      for (const p of prefixes) state.log.push({ what: 'remove', path: p });
      await json(200, [])(route);
      return;
    }
    const file = decodeURIComponent(
      new URL(req.url()).pathname.replace('/storage/v1/object/practice-video/', ''),
    );
    const bytes = req.postDataBuffer() ?? Buffer.alloc(0);
    state.log.push({ what: 'upload', path: file, bytes });
    const status = state.uploads.shift() ?? 200;
    await json(
      status,
      status === 200 ? { Key: `practice-video/${file}`, Id: 'x' } : { message: 'refused' },
    )(route);
  });
  await page.route(`${BACKEND}/storage/v1/object/sign/practice-video/**`, async (route) => {
    const req = route.request();
    const file = new URL(req.url()).pathname.replace('/storage/v1/object/sign/practice-video/', '');
    if (req.method() === 'POST') {
      state.log.push({ what: 'sign', path: decodeURIComponent(file) });
      await json(200, { signedURL: `/object/sign/practice-video/${file}?token=t` })(route);
      return;
    }
    await route.fulfill({ status: 200, contentType: 'video/mp4', body: DEMO });
  });
  await openSignedIn(page, coachSession('aal2', FACTORS), path);
  return state;
}

const field = (page: Page) => page.getByRole('group', { name: 'Demo video' });

async function chooseClip(page: Page, files: string | { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser');
  await field(page)
    .getByRole('button', { name: /Add a demo video|Choose another clip/ })
    .click();
  await (await chooser).setFiles(files);
}

/**
 * The video element's state once it has read the file's header. A failure (an error, or nothing
 * read in 15 s) names the element's state and, for a file from the device, its size and its H.264
 * profile and level, and attaches the file itself to the report, to be looked into.
 */
async function loaded(page: Page, selector: string) {
  const video = page.locator(selector);
  await expect(video).toBeVisible();
  const read = () =>
    video.evaluate((el: HTMLVideoElement) => ({
      ready: el.readyState,
      error: el.error ? `${String(el.error.code)} ${el.error.message}` : null,
      network: el.networkState,
    }));
  // Waited for, then judged with the details, so a stall says as much as an error.
  await expect
    .poll(
      async () => {
        const r = await read();
        return r.ready > 0 || r.error !== null;
      },
      { timeout: 15_000 },
    )
    .toBe(true)
    .catch(() => undefined);
  const state = await read();
  if (state.ready === 0) {
    const file = await video.evaluate(async (el: HTMLVideoElement) => {
      if (!el.currentSrc.startsWith('blob:')) return null;
      const bytes = new Uint8Array(await (await fetch(el.currentSrc)).arrayBuffer());
      const text = new TextDecoder('latin1').decode(bytes);
      const at = text.indexOf('avcC');
      return {
        size: bytes.length,
        avcC: at < 0 ? null : Array.from(bytes.slice(at + 4, at + 8)),
        base64: btoa(text),
      };
    });
    if (file) {
      await test.info().attach('video-that-did-not-load.mp4', {
        body: Buffer.from(file.base64, 'base64'),
        contentType: 'video/mp4',
      });
    }
    const said = { ...state, size: file?.size, avcC: file?.avcC };
    expect(state.ready, `the video didn’t load: ${JSON.stringify(said)}`).toBeGreaterThan(0);
  }
  return video.evaluate((el: HTMLVideoElement) => ({
    src: el.currentSrc,
    duration: el.duration,
    error: el.error?.code ?? null,
    width: el.videoWidth,
  }));
}

/** The file the editor shows (a new clip, from the device): its type, size and the boxes it holds. */
async function madeFile(page: Page) {
  const video = page.locator('.library-video-player');
  await expect(video).toHaveAttribute('src', /^blob:/);
  return video.evaluate(async (el: HTMLVideoElement) => {
    const blob = await (await fetch(el.src)).blob();
    const text = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
    return {
      src: el.src,
      type: blob.type,
      size: blob.size,
      boxes: { ftyp: text.includes('ftypisom'), avc1: text.includes('avc1'), mp4a: text.includes('mp4a') },
    };
  });
}

test.describe('a practice’s demo video, for the coach', () => {
  test('@core adds a clip: made smaller on the device, shown, uploaded before the practice names it', async ({
    page,
  }) => {
    const state = await openEditor(page, '/coach/library/new');
    await page.getByLabel('Type').selectOption('yoga');
    await page.getByLabel('Length in minutes').fill('10');
    await page.getByRole('group', { name: 'English' }).getByLabel('Title').fill('Sun salutation');
    await page.getByRole('group', { name: 'Español' }).getByLabel('Title').fill('Saludo al sol');

    await expect(field(page).getByRole('status')).toHaveText('No demo video.');
    await expect(field(page)).toContainText('Demo videos: 100 MB of 500 MB used.');
    await chooseClip(page, DEMO_PATH);
    await expect(field(page).getByRole('status')).toHaveText(
      /^New: 0:0[12], \d+(\.\d)?\u00a0kB\. It uploads when you save\.$/,
      { timeout: 30_000 },
    );
    // Shown from the device, an MP4 the app made (its own boxes, H.264 and AAC, the picture at its
    // own size): nothing has gone up yet.
    const made = await madeFile(page);
    expect(made.src).toMatch(/^blob:/);
    expect(made.type).toBe('video/mp4');
    expect(made.boxes).toEqual({ ftyp: true, avc1: true, mp4a: true });
    expect(made.size).toBeLessThan(DEMO.length * 3);
    expect(state.log).toEqual([]);
    await noSeriousAxeViolations(page);

    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'POST']);
    const upload = state.log[0];
    const uploaded = upload?.path ?? '';
    expect(uploaded).toMatch(VIDEO_PATH);
    // Sent as video/mp4. (Playwright's WebKit reports a multipart body without a Blob's bytes, so
    // the file's own boxes are checked above, from the page.)
    expect(upload?.bytes?.toString('latin1') ?? '').toContain('Content-Type: video/mp4');
    expect(state.log[1]?.body).toMatchObject({ coach_id: COACH_ID, video_path: uploaded, audio_path: null });
  });

  test('the clip made on the device plays in the editor at its own size', async ({ page }) => {
    await openEditor(page, '/coach/library/new');
    await chooseClip(page, DEMO_PATH);
    await expect(field(page).getByRole('status')).toContainText('It uploads when you save.', {
      timeout: 30_000,
    });
    const shown = await loaded(page, '.library-video-player');
    expect(shown.src).toMatch(/^blob:/);
    expect(shown.error).toBeNull();
    expect(shown.width).toBe(320);
    expect(shown.duration).toBeGreaterThan(1.5);
  });

  test('a stored video is watched by a short link, replaced (the old file goes after the save) or removed', async ({
    page,
  }) => {
    const state = await openEditor(page, '/coach/library/p-sun', {
      rows: [base('p-sun', { video_path: OLD })],
    });
    await expect(field(page).getByRole('status')).toHaveText('A demo video is attached.');
    // Opening the form downloads nothing; Watch signs it.
    expect(state.log).toEqual([]);
    await field(page).getByRole('button', { name: 'Watch' }).click();
    expect((await loaded(page, '.library-video-player')).error).toBeNull();
    expect(state.log).toEqual([{ what: 'sign', path: OLD }]);
    state.log.length = 0;

    await chooseClip(page, DEMO_PATH);
    await expect(field(page).getByRole('status')).toContainText('It uploads when you save.', {
      timeout: 30_000,
    });
    await expect(field(page).getByRole('button', { name: 'Keep the current video' })).toBeVisible();
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'PATCH', 'remove']);
    const uploaded = state.log[0]?.path ?? '';
    expect(state.log[1]?.body).toMatchObject({ video_path: uploaded });
    expect(state.log[2]?.path).toBe(OLD);

    state.log.length = 0;
    await page.goto('/coach/library/p-sun');
    await field(page).getByRole('button', { name: 'Remove demo video' }).click();
    await expect(field(page).getByRole('status')).toHaveText('No demo video.');
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log).toEqual([
      { what: 'PATCH', body: expect.objectContaining({ video_path: null }) as unknown },
      { what: 'remove', path: uploaded },
    ]);
  });

  test('turns away what it can’t take before anything goes up, and an upload the room refuses', async ({
    page,
  }) => {
    const state = await openEditor(page, '/coach/library/p-sun', {
      rows: [base('p-sun')],
      used: 500 * MB - 1000,
    });
    // Not a video at all.
    await chooseClip(page, { name: 'notes.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a video') });
    await expect(field(page).getByRole('alert')).toHaveText(
      'That file can’t be read as a video. Choose an MP4 or MOV clip.',
      { timeout: 30_000 },
    );
    await expect(field(page).getByRole('status')).toHaveText('No demo video.');
    // Bigger than the room left: said before it is encoded.
    await chooseClip(page, DEMO_PATH);
    await expect(field(page).getByRole('alert')).toHaveText(
      'There isn’t room for that clip. Remove a demo video you no longer use, or choose a shorter one.',
      { timeout: 30_000 },
    );
    expect(state.log).toEqual([]);

    // Room enough when chosen, but another tab used it meanwhile: Storage refuses, and the page says why.
    state.used = 100 * MB;
    state.uploads = [403];
    await page.reload();
    await chooseClip(page, DEMO_PATH);
    await expect(field(page).getByRole('status')).toContainText('It uploads when you save.', {
      timeout: 30_000,
    });
    state.used = 500 * MB;
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toHaveText(
      'Not saved: there isn’t room for this demo video. Remove one you no longer use and try again.',
    );
    expect(state.log.map((l) => l.what)).toEqual(['upload']);

    // The coach has room, but every file together is nearly at the 850 MB: the room, again.
    state.used = 100 * MB;
    state.allUsed = 850 * MB - 1000;
    state.uploads = [403];
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toHaveText(
      'Not saved: there isn’t room for this demo video. Remove one you no longer use and try again.',
    );

    // Room everywhere, and still refused: the video didn't upload.
    state.allUsed = 300 * MB;
    state.uploads = [403];
    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toHaveText(
      'Not saved: the demo video didn’t upload. Check the connection and try again.',
    );
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'upload', 'upload']);
  });

  test('deleting a practice takes its video with it', async ({ page }) => {
    const state = await openEditor(page, '/coach/library/p-sun', {
      rows: [base('p-sun', { video_path: OLD })],
    });
    await page.getByRole('button', { name: 'Delete practice' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log).toEqual([{ what: 'DELETE' }, { what: 'remove', path: OLD }]);
  });

  test('Usage shows the room used for demo videos', async ({ page }) => {
    await routeCoach(page, { factors: FACTORS });
    await page.route(
      `${BACKEND}/rest/v1/rpc/usage_summary*`,
      json(200, {
        database_bytes: 14 * MB,
        storage_bytes: 130 * MB,
        emails_today: 1,
        emails_month: 2,
        calls_today: 3,
        calls_month: 4,
        counted_since: '2026-12-01',
      }),
    );
    await page.route(
      `${BACKEND}/rest/v1/rpc/practice_video_space*`,
      json(200, {
        used_bytes: 125 * MB,
        cap_bytes: 500 * MB,
        all_used_bytes: 400 * MB,
        all_cap_bytes: 850 * MB,
      }),
    );
    await openSignedIn(page, coachSession('aal2', FACTORS), '/coach/usage');
    const row = page
      .locator('.usage-row')
      .filter({ has: page.getByRole('term').getByText('Demo videos', { exact: true }) });
    await expect(row.locator('.usage-figure')).toHaveText('125 MB of 500 MB');
    await expect(row).toContainText('Part of file storage');
    const all = page
      .locator('.usage-row')
      .filter({ has: page.getByRole('term').getByText('All files, for new videos', { exact: true }) });
    await expect(all.locator('.usage-figure')).toHaveText('400 MB of 850 MB');
    await expect(all).toContainText('New demo videos pause once all files reach this');
  });
});

const VIDEO_FILE = '00000000-0000-4000-8000-0000000000c1/00000000-0000-4000-8000-0000000000b1.mp4';

/** Today as guided.ts routes it, with a demo video on Box breathing, and what watching it costs. */
async function routeWatching(page: Page, file: Buffer = DEMO) {
  await routeGuided(page);
  const asked = { signs: 0, downloads: 0 };
  await page.route(
    `${BACKEND}/rest/v1/practices*`,
    json(
      200,
      GUIDES.map((g) => (g.id === 'pr-box' ? { ...g, video_path: VIDEO_FILE } : g)),
    ),
  );
  await page.route(`${BACKEND}/functions/v1/practice-audio-url`, async (route) => {
    const body = route.request().postDataJSON() as { kind?: string };
    if (body.kind !== 'video') {
      await route.fallback();
      return;
    }
    asked.signs += 1;
    expect(body).toEqual({ practice_id: 'pr-box', kind: 'video' });
    await json(200, {
      path: `/storage/v1/object/sign/practice-video/${VIDEO_FILE}?token=t`,
      expires_in: 600,
    })(route);
  });
  await page.route(`${BACKEND}/storage/v1/object/sign/practice-video/**`, async (route) => {
    asked.downloads += 1;
    await route.fulfill({ status: 200, contentType: 'video/mp4', body: file });
  });
  return asked;
}

test.describe('a practice’s demo video, for the client', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('@core Watch how fetches the video once, plays it in the sheet, then from the device', async ({
    page,
  }) => {
    const asked = await routeWatching(page);
    await page.goto('/today');
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    const watch = sheet.getByRole('button', { name: 'Watch how: Box breathing' });
    await expect(watch).toBeVisible();
    // Nothing fetched until it is asked for.
    expect(asked).toEqual({ signs: 0, downloads: 0 });
    // Only where the coach added one.
    await sheet.press('Escape');
    await page.locator('.practice-open', { hasText: 'Easy walk' }).click();
    await expect(page.getByRole('dialog', { name: 'Easy walk' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Watch how/ })).toHaveCount(0);
    await page.getByRole('dialog', { name: 'Easy walk' }).press('Escape');

    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    await sheet.getByRole('button', { name: 'Watch how: Box breathing' }).click();
    const first = await loaded(page, '.guide-video-player');
    expect(first.src).toMatch(/^blob:/);
    expect(first.error).toBeNull();
    expect(first.duration).toBeGreaterThan(1.5);
    await expect(sheet.getByRole('region', { name: 'Demo video' })).toBeVisible();
    expect(asked).toEqual({ signs: 1, downloads: 1 });
    await noSeriousAxeViolations(page);
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();

    // Watched again: the kept copy plays, with no call at all.
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    await sheet.getByRole('button', { name: 'Watch how: Box breathing' }).click();
    expect((await loaded(page, '.guide-video-player')).error).toBeNull();
    expect(asked).toEqual({ signs: 1, downloads: 1 });
  });

  test('a clip made in WebKit (Constrained Baseline) plays in the sheet', async ({ page }) => {
    const asked = await routeWatching(page, WEBKIT_MADE);
    await page.goto('/today');
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await sheet.getByRole('button', { name: 'Watch how: Box breathing' }).click();
    const shown = await loaded(page, '.guide-video-player');
    expect(shown.error).toBeNull();
    expect(shown.width).toBe(320);
    expect(shown.duration).toBeGreaterThan(1.5);
    expect(asked).toEqual({ signs: 1, downloads: 1 });
  });

  // @chromium-only: Playwright's WebKit, offline, won't load a blob: URL into a video at all (a
  // platform limit listed in docs/TESTING.md).
  test('@chromium-only a video watched once plays offline from the device', async ({ page, context }) => {
    const asked = await routeWatching(page);
    await page.goto('/today');
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await sheet.getByRole('button', { name: 'Watch how: Box breathing' }).click();
    expect((await loaded(page, '.guide-video-player')).error).toBeNull();
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();

    await context.setOffline(true);
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    await sheet.getByRole('button', { name: 'Watch how: Box breathing' }).click();
    const offline = await loaded(page, '.guide-video-player');
    expect(offline.error).toBeNull();
    expect(offline.duration).toBeGreaterThan(1.5);
    expect(asked).toEqual({ signs: 1, downloads: 1 });
    await context.setOffline(false);
  });

  test('offline before it was ever watched: it says it needs a connection the first time', async ({
    page,
    context,
  }) => {
    const asked = await routeWatching(page);
    await page.goto('/today');
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await context.setOffline(true);
    await sheet.getByRole('button', { name: 'Watch how: Box breathing' }).click();
    await expect(sheet.getByText('The video needs a connection the first time.')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(asked).toEqual({ signs: 0, downloads: 0 });
    await context.setOffline(false);
    await sheet.getByRole('button', { name: 'Try again' }).click();
    expect((await loaded(page, '.guide-video-player')).error).toBeNull();
    expect(asked).toEqual({ signs: 1, downloads: 1 });
  });
});
