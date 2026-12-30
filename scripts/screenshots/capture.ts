/**
 * The README's screenshots (docs/screenshots/), taken from the real app built for tests and answered
 * by the guide films' demo data (fictional people, nothing from a real back end: scripts/video/demo).
 * Re-make them after a release, so the README shows the app as it is:
 *
 *   pnpm build:e2e
 *   pnpm screenshots
 *
 * Needs ffmpeg (for the demo video, the stand-in photos and the WebP files). Client screens are an
 * iPhone-sized phone (390 × 844 at 2×), light and dark; coach screens a 1440 × 900 desktop. Animations
 * are settled with reduced motion, so each image is the screen at rest. The PNGs stay in
 * artifacts/screenshots/raw (never committed); the WebPs replace docs/screenshots/ whole.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { BACKEND, TEST_USER_ID } from '../../e2e/session';
import { setupClient, signedIn, signedOut } from '../video/demo/client';
import { DEMO_CLIENT_ID, setupCoach } from '../video/demo/coach';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PORT = 4179;
const ORIGIN = `http://localhost:${String(PORT)}`;
const WORK = join(ROOT, 'artifacts/screenshots');
const RAW = join(WORK, 'raw');
const OUT = join(ROOT, 'docs/screenshots');
const MB = 1024 * 1024;

type Theme = 'light' | 'dark';
type Files = { video: Buffer; photos: Buffer[] };
type Colour = number | string;

/** A colour from the app's light tokens, for ffmpeg (0xRRGGBB): a tint by number, or a token by name. */
function colour(c: Colour): string {
  const name = typeof c === 'number' ? `tint-${String(c)}` : c;
  const tokens = readFileSync(join(ROOT, 'src/styles/tokens.css'), 'utf8');
  const hex = new RegExp(`--${name}: #([0-9a-f]{6})`).exec(tokens)?.[1];
  if (!hex) throw new Error(`tokens.css has no --${name}.`);
  return `0x${hex}`;
}

function ffmpeg(args: string[]): void {
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
}

/**
 * A small painted landscape in the app's colours (sky, sun, hills): a stand-in for a profile photo,
 * so no real person appears. `colours` are the sky's top and foot, the sun and the hills; `phase`
 * moves the hills and the sun.
 */
function standInPhoto(file: string, colours: [Colour, Colour, Colour, Colour], phase: number): Buffer {
  const rgb = colours.map((c) => {
    const hex = colour(c).slice(2);
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  });
  const [top, foot, sun, hill] = rgb as [number[], number[], number[], number[]];
  const sunX = 150 + 70 * phase;
  const channel = (i: number) =>
    `if(gt(Y,330+28*sin(X/64+${String(phase)})),${String(hill[i])},` +
    `if(lt(hypot(X-${String(sunX)},Y-200),62),${String(sun[i])},` +
    `${String(top[i])}+(${String(foot[i])}-${String(top[i])})*Y/H))`;
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=512x512:d=1',
    '-vf',
    `format=rgb24,geq=r='${channel(0)}':g='${channel(1)}':b='${channel(2)}',gblur=sigma=3`,
    '-frames:v',
    '1',
    file,
  ]);
  return readFileSync(file);
}

/** A short demo video (H.264 + AAC, silent): the app's icon on a slow drift in the app's tints. */
function standInVideo(file: string): Buffer {
  ffmpeg([
    '-i',
    join(ROOT, 'public/icon-192.png'),
    '-f',
    'lavfi',
    '-i',
    `gradients=s=640x360:c0=${colour(1)}:c1=${colour('color-accent')}:c2=${colour(2)}:c3=${colour(6)}:n=4:speed=0.02:d=3:r=24,gblur=sigma=10,vignette=PI/5`,
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=mono',
    '-filter_complex',
    '[0]scale=128:-1[icon];[1][icon]overlay=(W-w)/2:(H-h)/2[v]',
    '-map',
    '[v]',
    '-map',
    '2:a',
    '-t',
    '3',
    '-c:v',
    'libx264',
    '-profile:v',
    'baseline',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-movflags',
    '+faststart',
    '-map_metadata',
    '-1',
    file,
  ]);
  return readFileSync(file);
}

async function serve(): Promise<ChildProcess> {
  // vite itself, not through pnpm, so stopping it stops the server.
  const child = spawn(
    join(ROOT, 'node_modules', '.bin', 'vite'),
    ['preview', '--port', String(PORT), '--strictPort'],
    {
      cwd: ROOT,
      stdio: 'ignore',
    },
  );
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null)
      throw new Error(`The preview server stopped: is port ${String(PORT)} in use?`);
    try {
      if ((await fetch(ORIGIN)).ok) return child;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error('The preview server did not start (run pnpm build:e2e first).');
}

/**
 * Adds the stand-in photos and the demo video to what the films' demo data answers, in the page's own
 * fetch (the demo answers the rows; this only names a file on some of them). A string, not a
 * function: tsx would wrap a function's inner functions in a helper the page doesn't have.
 */
const NAME_FILES = `(() => {
  const real = window.fetch.bind(window);
  const VIDEO = '00000000-0000-4000-8000-0000000c0ac4/00000000-0000-4000-8000-00000000d3e0.mp4';
  const PHOTOS = { 'Ana Ruiz': 1, 'Tomás Ortega': 2, 'Mei Chen': 3, 'Kwame Mensah': 4, 'Aiko Tanaka': 2, 'Lucía Marín': 3 };
  const touch = (row) => {
    if (!row || typeof row !== 'object') return;
    if (row.id === 'pr-breath' || row.title_en === 'Sun salutation') row.video_path = VIDEO;
    if (typeof row.full_name === 'string' && PHOTOS[row.full_name])
      row.avatar_path = row.client_id + '/00000000-0000-4000-8000-00000000000' + PHOTOS[row.full_name] + '.jpg';
  };
  window.fetch = async function (input, init) {
    const res = await real(input, init);
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
    if (method !== 'GET' || !/\\/rest\\/v1\\/(practices|coach_client_summary)/.test(url)) return res;
    try {
      const body = await res.clone().json();
      if (Array.isArray(body)) body.forEach(touch); else touch(body);
      return new Response(JSON.stringify(body), { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch {
      return res;
    }
  };
})();`;

const sendJson = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function routeFiles(page: Page, files: Files): Promise<void> {
  const send = (route: Route, contentType: string, body: Buffer) =>
    route.fulfill({ status: 200, contentType, body, headers: { 'access-control-allow-origin': '*' } });
  // Profile photos: the client's own (in Me) and the roster's, each a stand-in picture.
  await page.route(`${BACKEND}/storage/v1/object/**`, async (route) => {
    const url = route.request().url();
    if (!url.includes('/profile-photos/') || route.request().method() !== 'GET') return route.fallback();
    const n = Number(/(\d)\.jpg/.exec(url)?.[1] ?? '0');
    return send(route, 'image/jpeg', files.photos[n] ?? (files.photos[0] as Buffer));
  });
  // The demo video: the client's link from practice-audio-url, the coach's from Storage's signing.
  await page.route(`${BACKEND}/functions/v1/practice-audio-url`, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } })
      : sendJson(route, {
          path: '/storage/v1/object/sign/practice-video/demo/clip.mp4?token=t',
          expires_in: 600,
        }),
  );
  await page.route(`${BACKEND}/storage/v1/object/sign/practice-video/**`, (route) => {
    if (route.request().method() === 'POST')
      return sendJson(route, { signedURL: '/object/sign/practice-video/demo/clip.mp4?token=t' });
    // Answered in ranges, as Storage does, so the player can seek without waiting.
    const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '');
    if (!range) return send(route, 'video/mp4', files.video);
    const size = files.video.length;
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    return route.fulfill({
      status: 206,
      contentType: 'video/mp4',
      body: files.video.subarray(start, end + 1),
      headers: {
        'access-control-allow-origin': '*',
        'accept-ranges': 'bytes',
        'content-range': `bytes ${String(start)}-${String(end)}/${String(size)}`,
      },
    });
  });
  await page.route(`${BACKEND}/storage/v1/object/info/practice-video/**`, (route) =>
    sendJson(route, { size: 2_400_000 }),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/practice_video_space*`, (route) =>
    sendJson(route, {
      used_bytes: 38 * MB,
      cap_bytes: 500 * MB,
      all_used_bytes: 64 * MB,
      all_cap_bytes: 850 * MB,
    }),
  );
}

const shots: string[] = [];

/** Lets fonts, images and the last frame settle, then saves the page. */
async function shoot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(RAW, `${name}.png`), animations: 'disabled', caret: 'hide' });
  shots.push(name);
  console.log(`  ${name}`);
}

async function scrollTop(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
}

async function centre(page: Page, selector: string): Promise<void> {
  await page
    .locator(selector)
    .first()
    .evaluate((el) => {
      el.scrollIntoView({ block: 'center' });
    });
}

/** The page's first video, paused on a frame that has been drawn. */
async function stillFrame(page: Page): Promise<void> {
  const video = page.locator('video').first();
  await video.waitFor({ timeout: 15_000 });
  const ready = (n: number) =>
    page.waitForFunction((min) => (document.querySelector('video')?.readyState ?? 0) >= min, n, {
      timeout: 10_000,
    });
  await ready(2);
  // Played for a moment, then paused, as a viewer would leave it (a seek alone leaves a spinner).
  await video.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });
  await page.waitForTimeout(1500);
  await video.evaluate((v: HTMLVideoElement) => {
    v.pause();
  });
  await ready(4);
  await page.addStyleTag({
    content: 'video::-webkit-media-controls-loading-panel { display: none !important; }',
  });
}

/** The "Marked as done" snackbar, gone by itself. */
async function snackbarGone(page: Page): Promise<void> {
  await page.getByText('Marked as done').waitFor({ state: 'hidden', timeout: 20_000 });
}

/** A level card that a tick can bring: thanked away. */
async function clearMilestone(page: Page): Promise<void> {
  const thanks = page.getByRole('button', { name: 'Thanks' });
  if (await thanks.isVisible().catch(() => false)) {
    await thanks.click();
    await thanks.waitFor({ state: 'hidden' });
  }
}

/** Only the preview and the stand-in back end are reachable: a build pointed at a real project is refused, not called. */
async function guarded(context: BrowserContext): Promise<BrowserContext> {
  await context.route(
    (url) => url.origin !== ORIGIN && url.origin !== 'http://127.0.0.1:54321',
    (route) => route.abort(),
  );
  return context;
}

async function phone(browser: Browser, theme: Theme, lang: 'en' | 'es'): Promise<BrowserContext> {
  return guarded(
    await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      colorScheme: theme,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
      locale: lang === 'es' ? 'es-ES' : 'en-GB',
      timezoneId: 'Europe/London',
      baseURL: ORIGIN,
    }),
  );
}

/** Opens a client page with the demo's storage (signed in or out, onboarded or not) and language. */
async function clientPage(
  context: BrowserContext,
  files: Files,
  lang: 'en' | 'es',
  storage: Record<string, string | null>,
): Promise<Page> {
  const page = await context.newPage();
  await setupClient(page, lang);
  await routeFiles(page, files);
  // The client's own photo, named on their profile (Me reads it with the rest of the profile).
  await page.route(`${BACKEND}/rest/v1/profiles*`, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const select = new URL(route.request().url()).searchParams.get('select') ?? '';
    return sendJson(route, {
      full_name: 'Ana López',
      locale: lang,
      timezone: 'Europe/London',
      reminder_time: '08:00:00',
      role: 'client',
      ...(select.includes('avatar_path')
        ? { avatar_path: `${TEST_USER_ID}/00000000-0000-4000-8000-000000000000.jpg` }
        : {}),
    });
  });
  await page.addInitScript({ content: NAME_FILES });
  await page.addInitScript(
    ([entries, locale]) => {
      for (const [k, v] of entries) {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      }
      localStorage.setItem('grw-prefs', JSON.stringify({ locale }));
    },
    [Object.entries(storage), lang] as const,
  );
  return page;
}

/**
 * Progress needs months behind it, and the films' client started two weeks ago: for the README's
 * Progress shots the same client started in mid-September, on 3 December (so "Your November" leads
 * the tab), with a feeling on most days, drifting from Steady towards Light, and five past weekly
 * reflections in the client's language. Fictional, like all the films' data.
 */
const PROGRESS_TODAY = '2026-12-03';
const PROGRESS_START = '2026-09-14';

function dayFrom(day: string, offset: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
}

async function progressDemo(page: Page, lang: 'en' | 'es'): Promise<void> {
  await page.clock.setSystemTime(new Date(`${PROGRESS_TODAY}T09:10:00Z`));
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, (route) => {
    const select = new URL(route.request().url()).searchParams.get('select') ?? '';
    if (route.request().method() !== 'GET' || !select.includes('started_on')) return route.fallback();
    return sendJson(route, { started_on: PROGRESS_START });
  });
  await page.route(`${BACKEND}/rest/v1/rpc/progress_days`, (route) => {
    const b = route.request().postDataJSON() as { from_date: string; to_date: string };
    const rows: Record<string, unknown>[] = [];
    for (let d = b.from_date; d <= b.to_date; d = dayFrom(d, 1)) {
      const n = Math.round((Date.parse(d) - Date.parse(PROGRESS_START)) / 86_400_000);
      if (d > PROGRESS_TODAY || n < 0) continue;
      const rest = n % 14 === 13;
      const missed = n % 11 === 7;
      const part = n % 5 === 4;
      const done = d === PROGRESS_TODAY ? 1 : rest || missed ? 0 : part ? 2 : 3;
      rows.push({
        day: d,
        due: rest ? 0 : 3,
        done,
        partial: part && !rest && !missed ? 1 : 0,
        feelings: done > 0 ? 1 : 0,
        notes: n % 9 === 2 ? 1 : 0,
        rest,
      });
    }
    return sendJson(route, rows);
  });
  const feelings: { id: number; mood: number; completions: { scheduled_for: string } }[] = [];
  for (let i = 79; i >= 1; i--) {
    if (i % 3 === 0 || (i > 44 && i < 52)) continue;
    const mood = i > 50 ? (i % 4 === 0 ? 2 : 3) : i > 21 ? (i % 5 === 0 ? 4 : 3) : i % 2 === 0 ? 4 : 5;
    feelings.push({
      id: feelings.length + 1,
      mood,
      completions: { scheduled_for: dayFrom(PROGRESS_TODAY, -i) },
    });
  }
  await page.route(`${BACKEND}/rest/v1/feedback*`, (route) => {
    const req = route.request();
    if (req.method() !== 'GET' || !req.url().includes('completions')) return route.fallback();
    return sendJson(route, feelings);
  });
  const texts =
    lang === 'es'
      ? [
          'Las mañanas fueron más fáciles.',
          'Semana intensa, pero mantuve la respiración.',
          null,
          'Dormí mejor.',
          'Más paciencia conmigo.',
        ]
      : [
          'Mornings felt easier.',
          'A busy week, but I kept the breathing.',
          null,
          'Slept better.',
          'More patient with myself.',
        ];
  const reflections = texts.map((text, k) => ({
    week_start: dayFrom(PROGRESS_TODAY, -10 - 7 * k),
    mood: k === 1 ? null : [4, 3, 3, 4, 3][k],
    text,
  }));
  await page.route(`${BACKEND}/rest/v1/reflections*`, (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const select = new URL(req.url()).searchParams.get('select') ?? '';
    // Progress reads their words; the points count the weeks.
    if (select === 'week_start,mood,text') return sendJson(route, reflections);
    if (select === 'week_start')
      return sendJson(
        route,
        reflections.map((r) => ({ week_start: r.week_start })),
      );
    return route.fallback();
  });
}

/** Scrolls a section's heading to the top of the screen. */
async function toHeading(page: Page, name: string): Promise<void> {
  await page.getByRole('heading', { name }).evaluate((el) => {
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24);
  });
}

/** Progress: the month just ended on top, then the twelve weeks and how they've felt. */
async function progressShots(browser: Browser, theme: Theme, files: Files, lang: 'en' | 'es'): Promise<void> {
  const context = await phone(browser, theme, lang);
  const page = await clientPage(context, files, lang, signedIn(true));
  await progressDemo(page, lang);
  await page.goto('/progress');
  if (lang === 'es') {
    await page.getByRole('region', { name: 'Cómo te has sentido' }).waitFor({ timeout: 15_000 });
    await toHeading(page, 'Cómo te has sentido');
    await shoot(page, `client-progress-es-${theme}`);
  } else {
    await page.getByRole('region', { name: 'How you’ve felt' }).waitFor({ timeout: 15_000 });
    await scrollTop(page);
    await shoot(page, `client-progress-${theme}`);
    await toHeading(page, 'Twelve weeks');
    await shoot(page, `client-progress-weeks-${theme}`);
  }
  await context.close();
}

async function clientShots(browser: Browser, theme: Theme, files: Files): Promise<void> {
  const t = (name: string) => `client-${name}-${theme}`;

  // Sign-in.
  {
    const context = await phone(browser, theme, 'en');
    const page = await clientPage(context, files, 'en', signedOut());
    await page.goto('/join');
    await page.getByRole('textbox', { name: 'Email' }).waitFor();
    await shoot(page, t('sign-in'));
    await context.close();
  }

  // Getting started: the first step, then the consents.
  {
    const context = await phone(browser, theme, 'en');
    const page = await clientPage(context, files, 'en', signedIn(false));
    await page.goto('/today');
    await page.getByRole('button', { name: 'Let’s begin' }).waitFor({ timeout: 15_000 });
    await shoot(page, t('welcome'));
    await page.getByRole('button', { name: 'Let’s begin' }).click();
    await page.getByRole('textbox', { name: 'Your name' }).waitFor();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('checkbox', { name: /using my health information/ }).click();
    await page.getByRole('checkbox', { name: /voice notes/ }).click();
    await shoot(page, t('consent'));
    await context.close();
  }

  // Today: a practice and its guide, Watch how, the tick and how it felt, supplements; then the tabs.
  {
    const context = await phone(browser, theme, 'en');
    const page = await clientPage(context, files, 'en', signedIn(true));
    await page.goto('/today');
    await page.locator('.today-orbit').waitFor({ timeout: 15_000 });
    await page.locator('.practice-open', { hasText: 'Box breathing' }).waitFor();

    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await sheet.getByRole('region', { name: 'How to practise' }).waitFor();
    const watch = sheet.getByRole('button', { name: /Watch how/ });
    await watch.waitFor({ timeout: 10_000 });
    await shoot(page, t('practice'));

    await watch.click();
    await stillFrame(page);
    await centre(page, 'video');
    await shoot(page, t('watch-how'));
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'hidden' });

    await page.getByRole('button', { name: 'Start Box breathing' }).click();
    await page.getByRole('region', { name: 'Breathing guide' }).waitFor();
    await page.waitForTimeout(2600);
    await shoot(page, t('breathing-guide'));
    await page.keyboard.press('Escape');
    await page.getByRole('region', { name: 'Breathing guide' }).waitFor({ state: 'hidden' });

    await page.getByRole('button', { name: 'Done: Box breathing' }).click();
    const feel = page.getByRole('dialog');
    await feel.locator('.moods').waitFor();
    await shoot(page, t('feeling'));
    await feel.getByRole('button', { name: 'Steady' }).click();
    await feel.waitFor({ state: 'hidden' }).catch(() => page.keyboard.press('Escape'));
    await clearMilestone(page);

    await page.getByRole('button', { name: 'Done: Sun salutation' }).click();
    await page.getByRole('dialog').locator('.moods').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Light', exact: true }).click();
    await page
      .getByRole('dialog')
      .waitFor({ state: 'hidden' })
      .catch(() => page.keyboard.press('Escape'));
    await clearMilestone(page);

    await page.locator('.supplement', { hasText: 'Vitamin D3' }).locator('.supplement-tick').click();
    // Points and levels: a level reached shows a quiet card on Today.
    await page.waitForTimeout(1200);
    // The README shows this card, so a run where it doesn't appear stops here.
    await page.locator('.milestone').waitFor({ timeout: 5_000 });
    await centre(page, '.milestone');
    await snackbarGone(page);
    await shoot(page, t('level'));
    await clearMilestone(page);
    await snackbarGone(page);
    await scrollTop(page);
    await shoot(page, t('today'));
    await centre(page, '.supplements');
    await shoot(page, t('supplements'));

    await page.getByRole('link', { name: 'Week' }).click();
    await page.locator('svg.orbit-week').waitFor();
    await scrollTop(page);
    await shoot(page, t('week'));
    await centre(page, 'textarea');
    await shoot(page, t('reflection'));

    await page.getByRole('link', { name: 'Sessions' }).click();
    await page.getByRole('link', { name: /^Book another session/ }).waitFor();
    await scrollTop(page);
    await shoot(page, t('sessions'));

    await page.getByRole('link', { name: 'Me' }).click();
    await page.getByRole('button', { name: 'Download my data' }).waitFor();
    await page.locator('main .avatar img').first().waitFor({ timeout: 10_000 });
    await scrollTop(page);
    await shoot(page, t('me'));
    await context.close();
  }
}

async function spanishShots(browser: Browser, files: Files): Promise<void> {
  const context = await phone(browser, 'light', 'es');
  const page = await clientPage(context, files, 'es', signedIn(true));
  await page.goto('/today');
  await page.locator('.today-orbit').waitFor({ timeout: 15_000 });
  await page.locator('.practice-open', { hasText: 'Respiración cuadrada' }).waitFor();
  await shoot(page, 'client-today-es-light');
  await page.getByRole('link', { name: 'Semana' }).click();
  await page.locator('svg.orbit-week').waitFor();
  await scrollTop(page);
  await shoot(page, 'client-week-es-light');
  await context.close();
}

async function coachShots(browser: Browser, theme: Theme, files: Files): Promise<void> {
  const context = await guarded(
    await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      colorScheme: theme,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
      locale: 'en-GB',
      timezoneId: 'Europe/London',
      baseURL: ORIGIN,
    }),
  );
  const page = await context.newPage();
  await setupCoach(page, 'en');
  await routeFiles(page, files);
  await page.route(`${BACKEND}/rest/v1/rpc/coach_email_settings*`, (route) =>
    sendJson(route, {
      address: 'coach@example.com',
      sign_in_address: 'coach@example.com',
      pending_address: null,
      code_expires_at: null,
      daily_digest: true,
      digest_time: '07:30:00',
      on_first_signin: true,
      on_setup_done: true,
      timezone: 'Europe/London',
    }),
  );
  // How many rest days a week the client may take (the films' demo leaves it out).
  await page.route(`${BACKEND}/rest/v1/client_settings*`, (route) => {
    const select = new URL(route.request().url()).searchParams.get('select') ?? '';
    if (route.request().method() !== 'GET' || !select.includes('rest_days_per_week')) return route.fallback();
    const one = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
    const row = { rest_days_per_week: 2 };
    return sendJson(route, one ? row : [row]);
  });
  await page.addInitScript({ content: NAME_FILES });
  const t = (name: string) => `coach-${name}-${theme}`;

  await page.goto('/coach');
  await page.getByText('Ana Ruiz').first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(800);
  await shoot(page, t('roster'));
  if (theme === 'dark') {
    await context.close();
    return;
  }

  await page.goto(`/coach/clients/${DEMO_CLIENT_ID}`);
  await page.getByText('Practice, last 12 weeks').first().waitFor({ timeout: 15_000 });
  await shoot(page, t('client'));
  await page
    .getByText('What they shared')
    .first()
    .evaluate((el) => {
      el.scrollIntoView({ block: 'start' });
    });
  await page.evaluate(() => {
    window.scrollBy(0, -100);
  });
  await shoot(page, t('client-shared'));

  await page.goto(`/coach/clients/${DEMO_CLIENT_ID}/programme`);
  await page.getByRole('button', { name: 'Edit Sun salutation' }).waitFor({ timeout: 15_000 });
  await shoot(page, t('programme'));

  await page.goto('/coach/library');
  await page.getByText('Sun salutation').first().waitFor({ timeout: 15_000 });
  await shoot(page, t('library'));
  await page
    .getByRole('link', { name: /Sun salutation/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Watch', exact: true }).click({ timeout: 15_000 });
  await stillFrame(page);
  await centre(page, 'video');
  await shoot(page, t('practice-video'));

  await page.goto('/coach/bookings');
  await page.waitForLoadState('networkidle');
  await shoot(page, t('bookings'));

  await page.goto('/coach/notifications');
  await page.waitForLoadState('networkidle');
  await shoot(page, t('email-updates'));

  await page.goto('/coach/usage');
  await page.locator('.usage-row').first().waitFor({ timeout: 15_000 });
  await shoot(page, t('usage'));
  await context.close();
}

/** Each PNG as a WebP for the README (the phone at its full 2× size; quality kept high for text). */
function toWebp(): void {
  // Every image the README names must have been taken, before the old ones are cleared.
  const named = [
    ...readFileSync(join(ROOT, 'README.md'), 'utf8').matchAll(/docs\/screenshots\/([\w-]+)\.webp/g),
  ].map((m) => m[1]);
  const missing = named.filter((n) => n !== undefined && !shots.includes(n));
  if (missing.length > 0) throw new Error(`Not taken, though the README shows them: ${missing.join(', ')}`);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  for (const name of shots) {
    ffmpeg([
      '-i',
      join(RAW, `${name}.png`),
      '-c:v',
      'libwebp',
      '-quality',
      '82',
      '-compression_level',
      '6',
      join(OUT, `${name}.webp`),
    ]);
  }
  const total = readdirSync(OUT).reduce((n, f) => n + statSync(join(OUT, f)).size, 0);
  console.log(`${String(shots.length)} screenshots, ${(total / MB).toFixed(2)} MB in docs/screenshots/`);
}

async function main(): Promise<void> {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(RAW, { recursive: true });
  const files: Files = {
    video: standInVideo(join(WORK, 'demo.mp4')),
    photos: [
      standInPhoto(join(WORK, 'photo-0.jpg'), [4, 2, 'color-warm', 'color-accent'], 0),
      standInPhoto(join(WORK, 'photo-1.jpg'), [2, 5, 'color-warm', 'color-night'], 1),
      standInPhoto(join(WORK, 'photo-2.jpg'), [7, 3, 5, 'color-accent'], 2),
      standInPhoto(join(WORK, 'photo-3.jpg'), [1, 2, 'color-warm', 'color-night'], 3),
      standInPhoto(join(WORK, 'photo-4.jpg'), [4, 7, 2, 'color-accent'], 4),
    ],
  };
  const server = await serve();
  const browser = await chromium.launch({ args: ['--lang=en-GB'] });
  try {
    for (const theme of ['light', 'dark'] as const) {
      console.log(`Client, ${theme}`);
      await clientShots(browser, theme, files);
    }
    console.log('Client, Spanish');
    await spanishShots(browser, files);
    console.log('Progress');
    for (const theme of ['light', 'dark'] as const) await progressShots(browser, theme, files, 'en');
    await progressShots(browser, 'light', files, 'es');
    for (const theme of ['light', 'dark'] as const) {
      console.log(`Coach, ${theme}`);
      await coachShots(browser, theme, files);
    }
  } finally {
    await browser.close();
    server.kill();
  }
  toWebp();
}

await main();
