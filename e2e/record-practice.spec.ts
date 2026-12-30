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

// Record here (DECISIONS 2026-12-30): the coach records a practice in the practice editor, through
// a fake microphone (a tone the test turns on and off, given in place of the browser's own), and the
// take is made AAC in an M4A on the device, listened back, trimmed, kept and uploaded on save.
// Playwright's WebKit encodes AAC; its Chromium on Linux can't, as Chrome on Linux can't, so there
// the panel says which browsers can, before anything is asked (and the tests check that there).

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const M4A_PATH = new RegExp(`^${COACH_ID}/[0-9a-f-]{36}\\.m4a$`);

type Row = Record<string, unknown> & { id: string };
const practice: Row = {
  id: 'p-nidra',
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
  video_path: null,
  programme_items: [],
};

type Mic = 'tone' | 'denied' | 'missing';

/**
 * Stands a tone in for the microphone: `window.__micLevel(x)` sets its loudness (0 for silence),
 * `window.__micAsked` counts the asks, and `mic` decides what the browser answers.
 */
async function fakeMicrophone(page: Page, mic: Mic) {
  await page.addInitScript((answer: Mic) => {
    const w = window as unknown as {
      __micLevel?: (x: number) => void;
      __micAsked: number;
      __micStopped: number;
    };
    w.__micAsked = 0;
    w.__micStopped = 0;
    const stop = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, 'stop')?.value as (
      this: MediaStreamTrack,
    ) => void;
    MediaStreamTrack.prototype.stop = function (this: MediaStreamTrack) {
      w.__micStopped += 1;
      stop.call(this);
    };
    const ask = (): Promise<MediaStream> => {
      w.__micAsked += 1;
      if (answer === 'denied') return Promise.reject(new DOMException('No', 'NotAllowedError'));
      if (answer === 'missing') return Promise.reject(new DOMException('None', 'NotFoundError'));
      const ctx = new AudioContext({ sampleRate: 48000 });
      const tone = ctx.createOscillator();
      tone.frequency.value = 220;
      const gain = ctx.createGain();
      gain.gain.value = 0.3;
      const out = ctx.createMediaStreamDestination();
      out.channelCount = 1;
      tone.connect(gain).connect(out);
      tone.start();
      void ctx.resume();
      w.__micLevel = (x) => {
        gain.gain.setValueAtTime(x, ctx.currentTime);
      };
      return Promise.resolve(out.stream);
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: ask, enumerateDevices: () => Promise.resolve([]) },
    });
  }, mic);
}

/**
 * The file in an upload, as the page hands it to Storage's client (which sends a Blob as multipart
 * form data, the file in its own part with the Blob's type): its type, the bytes at 4 to 8 (an MP4's
 * first box says `ftyp`) and its size. Read in the page, as Playwright's WebKit leaves a Blob's bytes
 * out of the request it shows a route.
 */
async function watchUploads(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __uploaded?: { type: string; head: string; bytes: number } };
    const append = Object.getOwnPropertyDescriptor(FormData.prototype, 'append')?.value as (
      this: FormData,
      ...args: unknown[]
    ) => void;
    FormData.prototype.append = function (this: FormData, ...args: unknown[]) {
      const value = args[1];
      if (value instanceof Blob)
        void value.arrayBuffer().then((b) => {
          const head = String.fromCharCode(...new Uint8Array(b, 4, 4));
          w.__uploaded = { type: value.type, head, bytes: b.byteLength };
        });
      append.apply(this, args);
    };
  });
}
const uploaded = (page: Page) =>
  page.evaluate(() => (window as unknown as { __uploaded?: unknown }).__uploaded ?? null);

/** The editor over routed answers: the practice, the bucket's uploads (recorded with their bytes). */
async function open(page: Page, lang: 'en' | 'es' = 'en') {
  const state = {
    log: [] as {
      what: string;
      path?: string;
      type?: string;
      head?: string;
      bytes?: number;
      body?: unknown;
    }[],
  };
  if (lang === 'es')
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
  await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/practices*`, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      await json(200, [practice])(route);
      return;
    }
    state.log.push({ what: req.method(), body: req.postDataJSON() as unknown });
    await route.fulfill({
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'content-range',
        'content-range': '*/1',
      },
    });
  });
  await page.route(`${BACKEND}/rest/v1/rpc/practice_video_space*`, async (route) => {
    await json(200, [{ used: 0, cap: 524_288_000, all_used: 10_485_760, all_cap: 891_289_600 }])(route);
  });
  await page.route(`${BACKEND}/storage/v1/object/practice-audio/**`, async (route) => {
    const req = route.request();
    state.log.push({
      what: 'upload',
      path: decodeURIComponent(new URL(req.url()).pathname.replace('/storage/v1/object/practice-audio/', '')),
    });
    await json(200, { Key: 'practice-audio/x', Id: 'x' })(route);
  });
  await openSignedIn(page, coachSession('aal2', FACTORS), '/coach/library/p-nidra');
  return state;
}

const recording = (page: Page) => page.getByRole('group', { name: 'Recording' });
const panel = (page: Page) => page.getByRole('region', { name: 'Record here' });
const level = (page: Page, x: number) =>
  page.evaluate((v) => {
    (window as unknown as { __micLevel: (x: number) => void }).__micLevel(v);
  }, x);

/**
 * Whether this browser makes AAC, pinned to the platform: Playwright's WebKit does; its Chromium on
 * Linux doesn't, as Chrome on Linux doesn't (checked 2026-12-30). Where it can't, the panel must say
 * so before asking for anything, which is what the test then checks in place of the recording.
 */
async function aacHere(page: Page, browserName: string): Promise<boolean> {
  const aac = await page.evaluate(async () => {
    if (typeof AudioEncoder === 'undefined') return false;
    const config = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 1, bitrate: 64000 };
    return (await AudioEncoder.isConfigSupported(config)).supported === true;
  });
  expect(aac).toBe(browserName === 'webkit');
  if (!aac) {
    await recording(page).getByRole('button', { name: 'Record here' }).click();
    await expect(panel(page).getByRole('alert')).toHaveText(CANT);
  }
  return aac;
}

/** The browser claims an AAC encoder, for the tests about the microphone that never encode. */
async function claimAac(page: Page) {
  await page.addInitScript(() => {
    const real = AudioEncoder.isConfigSupported.bind(AudioEncoder);
    AudioEncoder.isConfigSupported = async (config) =>
      config.codec.startsWith('mp4a') ? { supported: true, config } : real(config);
  });
}

/** No WebCodecs at all (an older browser). */
async function noWebCodecs(page: Page) {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'AudioEncoder');
  });
}

const CANT =
  'This browser can’t make the kind of file every phone plays. Record in Chrome or Edge on a Mac or Windows computer, or Safari on a Mac. You can still choose a file you recorded elsewhere.';

test.describe('Record here', () => {
  test('@core records, pauses, listens back, trims the quiet, keeps and uploads an M4A on save', async ({
    page,
    browserName,
  }) => {
    // About six seconds of recording, then the encoding, on a shared runner.
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    await watchUploads(page);
    const state = await open(page);
    if (!(await aacHere(page, browserName))) return;
    await recording(page).getByRole('button', { name: 'Record here' }).click();
    await expect(panel(page).getByRole('heading', { name: 'Record here' })).toBeFocused();
    await expect(panel(page).getByText(/Your browser will ask to use the microphone/)).toBeVisible();
    await expect(panel(page).getByText('Tips for a clear recording')).toBeVisible();
    // Nothing is asked of the browser until the coach says so.
    expect(await page.evaluate(() => (window as unknown as { __micAsked: number }).__micAsked)).toBe(0);

    await panel(page).getByRole('button', { name: 'Use the microphone' }).click();
    await expect(panel(page).getByRole('status')).toHaveText(
      'Ready. Speak to check the level, then press Record.',
    );
    await expect(panel(page).getByRole('button', { name: 'Record' })).toBeFocused();
    await noSeriousAxeViolations(page);

    // About 1.5 s of quiet, 2 s of tone (with a pause in it), 1.5 s of quiet.
    await level(page, 0);
    await panel(page).getByRole('button', { name: 'Record' }).click();
    await expect(panel(page).getByRole('status')).toHaveText(/^Recording, \d+:\d\d$/);
    // Save waits for the take.
    await expect(page.getByRole('button', { name: 'Save practice' })).toBeDisabled();
    await expect(panel(page).getByText('Keep the take or close this before saving.')).toBeVisible();
    await page.waitForTimeout(1500);
    await level(page, 0.3);
    await page.waitForTimeout(1000);
    await panel(page).getByRole('button', { name: 'Pause' }).click();
    await expect(panel(page).getByRole('status')).toHaveText(/^Paused at \d+:\d\d$/);
    await page.waitForTimeout(800);
    await panel(page).getByRole('button', { name: 'Carry on' }).click();
    await page.waitForTimeout(1000);
    await level(page, 0);
    await page.waitForTimeout(1500);
    await panel(page).getByRole('button', { name: 'Stop' }).click();

    // About five seconds recorded (the pause left out), plus however long the taps took.
    const take = /^Your take, 0:(\d\d), \d+\skB\. Listen back, then keep it or record again\.$/;
    const lengthOf = async () =>
      Number(take.exec((await panel(page).getByRole('status').textContent()) ?? '')?.[1]);
    await expect(panel(page).getByRole('status')).toHaveText(take, { timeout: 15_000 });
    const whole = await lengthOf();
    expect(whole).toBeGreaterThanOrEqual(4);
    // The microphone is let go once the take is made.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __micStopped: number }).__micStopped))
      .toBeGreaterThan(0);
    await expect(panel(page).getByRole('button', { name: 'Keep this take' })).toBeFocused();
    await expect(panel(page).getByRole('button', { name: 'Listen' })).toBeVisible();

    await panel(page).getByRole('checkbox', { name: 'Trim the quiet at the start and end' }).check();
    await expect(
      panel(page).getByText(/^Trimmed \d+(\.\d)?\s\w+ from the start and \d+(\.\d)?\s\w+ from the end\.$/),
    ).toBeVisible();
    // Trimmed, it is the tone and a little either side: shorter by at least the quiet at the start.
    await expect.poll(lengthOf).toBeLessThan(whole);

    await panel(page).getByRole('button', { name: 'Keep this take' }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(recording(page).getByRole('button', { name: 'Record here' })).toBeFocused();
    await expect(recording(page).getByRole('status')).toHaveText(
      /^New: Recording\.m4a \(0:\d\d, under 0\.1 MB\)\. It uploads when you save\.$/,
    );
    expect(state.log).toEqual([]);

    await page.getByRole('button', { name: 'Save practice' }).click();
    await expect(page).toHaveURL(/\/coach\/library$/);
    expect(state.log.map((l) => l.what)).toEqual(['upload', 'PATCH']);
    const up = state.log[0];
    expect(up?.path).toMatch(M4A_PATH);
    // An M4A: its type, and its first box says `ftyp`.
    expect(await uploaded(page)).toMatchObject({ type: 'audio/mp4', head: 'ftyp' });
    expect(((await uploaded(page)) as { bytes: number }).bytes).toBeGreaterThan(10_000);
    expect(state.log[1]?.body).toMatchObject({ audio_path: up?.path });
  });

  test('record again drops the take; a silent take and a closed panel keep nothing', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    const state = await open(page);
    if (!(await aacHere(page, browserName))) return;
    await recording(page).getByRole('button', { name: 'Record here' }).click();
    await panel(page).getByRole('button', { name: 'Use the microphone' }).click();
    await level(page, 0);
    // Three seconds of nothing: the panel says so.
    await expect(panel(page).getByRole('status')).toHaveText(/No sound is reaching the microphone/, {
      timeout: 6000,
    });
    await panel(page).getByRole('button', { name: 'Record' }).click();
    await page.waitForTimeout(1200);
    await panel(page).getByRole('button', { name: 'Stop' }).click();
    await expect(panel(page).getByRole('alert')).toHaveText(
      'This take is silent. Check the microphone, then record again.',
    );
    await expect(panel(page).getByRole('button', { name: 'Keep this take' })).toBeDisabled();
    await expect(panel(page).getByRole('button', { name: 'Listen' })).toHaveCount(0);

    await panel(page).getByRole('button', { name: 'Record again' }).click();
    await expect(panel(page).getByRole('status')).toHaveText(/^(Ready\.|No sound)/);
    await expect(panel(page).getByRole('alert')).toHaveText('');
    await panel(page).getByRole('button', { name: 'Close' }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');
    await expect(page.getByRole('button', { name: 'Save practice' })).toBeEnabled();
    expect(state.log).toEqual([]);
  });

  test('a blocked or missing microphone says what to do, and Try again asks again', async ({ page }) => {
    await fakeMicrophone(page, 'denied');
    await claimAac(page);
    await open(page);
    await recording(page).getByRole('button', { name: 'Record here' }).click();
    await panel(page).getByRole('button', { name: 'Use the microphone' }).click();
    await expect(panel(page).getByRole('alert')).toHaveText(
      'The microphone is blocked for this site. Allow it from the icon in the address bar, then try again.',
    );
    await expect(panel(page).getByRole('button', { name: 'Try again' })).toBeFocused();
    await panel(page).getByRole('button', { name: 'Try again' }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __micAsked: number }).__micAsked))
      .toBe(2);
  });

  test('in Spanish', async ({ page }) => {
    await fakeMicrophone(page, 'missing');
    await claimAac(page);
    await open(page, 'es');
    await page.getByRole('button', { name: 'Grabar aquí' }).click();
    const es = page.getByRole('region', { name: 'Grabar aquí' });
    await expect(es.getByText('Consejos para una grabación clara')).toBeVisible();
    await es.getByRole('button', { name: 'Usar el micrófono' }).click();
    await expect(es.getByRole('alert')).toHaveText(
      'No se ha encontrado ningún micrófono. Conecta uno o enciéndelo y vuelve a intentarlo.',
    );
  });

  test('@core without an AAC encoder, says which browsers can, asks nothing, and a file can still be chosen', async ({
    page,
  }) => {
    await fakeMicrophone(page, 'tone');
    await noWebCodecs(page);
    await open(page);
    await recording(page).getByRole('button', { name: 'Record here' }).click();
    await expect(panel(page).getByRole('alert')).toHaveText(CANT);
    await expect(panel(page).getByRole('button', { name: 'Use the microphone' })).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __micAsked: number }).__micAsked)).toBe(0);
    await expect(recording(page).getByRole('button', { name: 'Choose a recording' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Save practice' })).toBeEnabled();
    await noSeriousAxeViolations(page);
  });
});
