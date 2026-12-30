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
 * `window.__micAsked` counts the asks, `window.__micStopped` the tracks stopped, and `mic` decides
 * what the browser answers. Test hooks: `__micUnplug()` ends the last track as an unplugged
 * microphone does; `__failStart` hands the recorder something that isn't a microphone's track;
 * `__failEncode` makes the browser's encoder throw; `__failTrim` makes reading a take fail;
 * `__encoders` counts the recorders' encoders set up.
 */
async function fakeMicrophone(page: Page, mic: Mic) {
  await page.addInitScript((answer: Mic) => {
    const w = window as unknown as {
      __micLevel?: (x: number) => void;
      __micUnplug?: () => void;
      __micAsked: number;
      __micStopped: number;
      __failStart?: boolean;
      __failEncode?: boolean;
      __failTrim?: boolean;
      __encoders: number;
    };
    w.__micAsked = 0;
    w.__micStopped = 0;
    w.__encoders = 0;
    const stop = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, 'stop')?.value as (
      this: MediaStreamTrack,
    ) => void;
    MediaStreamTrack.prototype.stop = function (this: MediaStreamTrack) {
      w.__micStopped += 1;
      stop.call(this);
    };
    const audioTracks = Object.getOwnPropertyDescriptor(MediaStream.prototype, 'getAudioTracks')?.value as (
      this: MediaStream,
    ) => MediaStreamTrack[];
    MediaStream.prototype.getAudioTracks = function (this: MediaStream) {
      if (w.__failStart) {
        w.__failStart = false;
        return [{} as MediaStreamTrack];
      }
      return audioTracks.call(this);
    };
    for (const name of ['arrayBuffer', 'stream', 'slice'] as const) {
      const real = Object.getOwnPropertyDescriptor(Blob.prototype, name)?.value as (
        this: Blob,
        ...args: unknown[]
      ) => unknown;
      Object.defineProperty(Blob.prototype, name, {
        configurable: true,
        writable: true,
        value(this: Blob, ...args: unknown[]) {
          if (w.__failTrim && name !== 'slice') throw new Error('unreadable');
          return real.apply(this, args);
        },
      });
    }
    if (typeof AudioEncoder !== 'undefined') {
      const encode = Object.getOwnPropertyDescriptor(AudioEncoder.prototype, 'encode')?.value as (
        this: AudioEncoder,
        data: AudioData,
      ) => void;
      AudioEncoder.prototype.encode = function (this: AudioEncoder, data: AudioData) {
        if (w.__failEncode) throw new DOMException('Encoder gone', 'EncodingError');
        encode.call(this, data);
      };
      const configure = Object.getOwnPropertyDescriptor(AudioEncoder.prototype, 'configure')?.value as (
        this: AudioEncoder,
        config: AudioEncoderConfig,
      ) => void;
      AudioEncoder.prototype.configure = function (this: AudioEncoder, config: AudioEncoderConfig) {
        // A recorder's encoder asks for a bit rate; the one-off check of the encoder's delay doesn't.
        if (config.bitrate !== undefined) w.__encoders += 1;
        configure.call(this, config);
      };
    }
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
      const stream = out.stream;
      w.__micLevel = (x) => {
        gain.gain.setValueAtTime(x, ctx.currentTime);
      };
      w.__micUnplug = () => {
        gain.gain.setValueAtTime(0, ctx.currentTime);
        audioTracks.call(stream)[0]?.dispatchEvent(new Event('ended'));
      };
      return Promise.resolve(stream);
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: ask, enumerateDevices: () => Promise.resolve([]) },
    });
  }, mic);
}

/** Reads one of the fake microphone's counters. */
const counter = (page: Page, name: '__micAsked' | '__micStopped' | '__encoders') =>
  page.evaluate((n) => (window as unknown as Record<string, number>)[n] ?? 0, name);
/** Sets one of the fake microphone's switches. */
const flag = (page: Page, name: '__failStart' | '__failEncode' | '__failTrim') =>
  page.evaluate((n) => {
    (window as unknown as Record<string, boolean>)[n] = true;
  }, name);
const unplug = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { __micUnplug: () => void }).__micUnplug();
  });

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
async function open(page: Page, lang: 'en' | 'es' = 'en', roomLeft = 880_803_840) {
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
  // The room across every bucket: 840 MiB free, or `roomLeft` bytes.
  const allCap = 891_289_600;
  await page.route(`${BACKEND}/rest/v1/rpc/practice_video_space*`, async (route) => {
    await json(200, {
      used_bytes: 0,
      cap_bytes: 524_288_000,
      all_used_bytes: allCap - roomLeft,
      all_cap_bytes: allCap,
    })(route);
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

/** Opens the panel, the microphone and starts a take (WebKit: the browser that encodes AAC here). */
async function startTake(page: Page) {
  await recording(page).getByRole('button', { name: 'Record here' }).click();
  await panel(page).getByRole('button', { name: 'Use the microphone' }).click();
  await expect(panel(page).getByRole('button', { name: 'Record' })).toBeFocused();
  await panel(page).getByRole('button', { name: 'Record' }).click();
  await expect(panel(page).getByRole('status')).toHaveText('Recording');
}

/** Stops the take under way and waits for it. */
async function stopTake(page: Page) {
  await panel(page).getByRole('button', { name: 'Stop' }).click();
  await expect(panel(page).getByRole('status')).toHaveText(/^Your take, /, { timeout: 15_000 });
}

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
    await expect(panel(page).getByRole('status')).toHaveText('Recording');
    // The focus moves with the main button; the running time is shown, never spoken.
    await expect(panel(page).getByRole('button', { name: 'Pause' })).toBeFocused();
    await expect(panel(page).getByTestId('record-clock')).toHaveText(/^\d+:\d\d$/);
    await expect(panel(page).getByTestId('record-clock')).toHaveAttribute('aria-hidden', 'true');
    // Save waits for the take.
    await expect(page.getByRole('button', { name: 'Save practice' })).toBeDisabled();
    await expect(panel(page).getByText('Keep the take or close this before saving.')).toBeVisible();
    await page.waitForTimeout(1500);
    await level(page, 0.3);
    await page.waitForTimeout(1000);
    await panel(page).getByRole('button', { name: 'Pause' }).click();
    await expect(panel(page).getByRole('status')).toHaveText('Paused');
    await expect(panel(page).getByRole('button', { name: 'Carry on' })).toBeFocused();
    await page.waitForTimeout(800);
    await panel(page).getByRole('button', { name: 'Carry on' }).click();
    await page.waitForTimeout(1000);
    await level(page, 0);
    await page.waitForTimeout(1500);
    await panel(page).getByRole('button', { name: 'Stop' }).click();

    // About five seconds recorded (the pause left out), plus however long the taps took.
    const take =
      /^Your take, 0:(\d\d), (?:under\s0\.1|\d+\.\d)\sMB\. Listen back, then keep it or record again\.$/;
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
    // Three seconds of nothing: the panel says so, on a line of its own under the state.
    await expect(panel(page).getByText(/No sound is reaching the microphone/)).toBeVisible({ timeout: 6000 });
    await expect(panel(page).getByRole('status')).toHaveText(
      'Ready. Speak to check the level, then press Record.',
    );
    await panel(page).getByRole('button', { name: 'Record' }).click();
    await page.waitForTimeout(1200);
    await panel(page).getByRole('button', { name: 'Stop' }).click();
    await expect(panel(page).getByRole('alert')).toHaveText(
      'This take is silent. Check the microphone, then record again.',
    );
    await expect(panel(page).getByRole('button', { name: 'Keep this take' })).toBeDisabled();
    await expect(panel(page).getByRole('button', { name: 'Listen' })).toHaveCount(0);
    // Nothing to listen back to, so the take's line doesn't offer it.
    await expect(panel(page).getByRole('status')).toHaveText(/^Your take, 0:\d\d, under\s0\.1\sMB\.$/);

    await panel(page).getByRole('button', { name: 'Record again' }).click();
    await expect(panel(page).getByRole('status')).toHaveText(/^(Ready\.|No sound)/);
    await expect(panel(page).getByRole('alert')).toHaveText('');
    await panel(page).getByRole('button', { name: 'Close' }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');
    await expect(page.getByRole('button', { name: 'Save practice' })).toBeEnabled();
    expect(state.log).toEqual([]);
  });

  test('Close or Record again with a take at stake asks first; thrown away, the microphone is let go', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    await open(page);
    if (!(await aacHere(page, browserName))) return;
    await startTake(page);
    // Paused, the quiet isn't news, however long it lasts.
    await level(page, 0);
    await panel(page).getByRole('button', { name: 'Pause' }).click();
    await page.waitForTimeout(4000);
    await expect(panel(page).getByRole('status')).toHaveText('Paused');
    await expect(panel(page).getByText(/No sound is reaching the microphone/)).toHaveCount(0);
    await panel(page).getByRole('button', { name: 'Carry on' }).click();
    await level(page, 0.3);

    await panel(page).getByRole('button', { name: 'Close' }).click();
    await expect(
      panel(page).getByText('Stop and throw away this take? It isn’t saved anywhere.'),
    ).toBeVisible();
    await expect(panel(page).getByRole('button', { name: 'Go back' })).toBeFocused();
    await panel(page).getByRole('button', { name: 'Go back' }).click();
    // Still recording, the focus back on the main button.
    await expect(panel(page).getByRole('status')).toHaveText('Recording');
    await expect(panel(page).getByRole('button', { name: 'Pause' })).toBeFocused();
    expect(await counter(page, '__micStopped')).toBe(0);

    await stopTake(page);
    await panel(page).getByRole('button', { name: 'Record again' }).click();
    await expect(panel(page).getByText('Throw away this take? It isn’t saved anywhere.')).toBeVisible();
    await panel(page).getByRole('button', { name: 'Go back' }).click();
    await expect(panel(page).getByRole('status')).toHaveText(/^Your take, /);

    await panel(page).getByRole('button', { name: 'Close' }).click();
    await panel(page).getByRole('button', { name: 'Throw it away' }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(recording(page).getByRole('status')).toHaveText('No recording.');
  });

  test('Close in the middle of a take lets go of the microphone', async ({ page, browserName }) => {
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    await open(page);
    if (!(await aacHere(page, browserName))) return;
    await startTake(page);
    await page.waitForTimeout(1000);
    await panel(page).getByRole('button', { name: 'Close' }).click();
    await panel(page).getByRole('button', { name: 'Throw it away' }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => counter(page, '__micStopped')).toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: 'Save practice' })).toBeEnabled();
  });

  test('a recorder that fails to start lets go of the microphone, and Try again opens only one', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    await open(page);
    if (!(await aacHere(page, browserName))) return;
    await recording(page).getByRole('button', { name: 'Record here' }).click();
    await panel(page).getByRole('button', { name: 'Use the microphone' }).click();
    await expect(panel(page).getByRole('button', { name: 'Record' })).toBeFocused();
    await flag(page, '__failStart');
    await panel(page).getByRole('button', { name: 'Record' }).click();
    await expect(panel(page).getByRole('alert')).toHaveText('The recording stopped unexpectedly. Try again.');
    await expect(panel(page).getByRole('button', { name: 'Try again' })).toBeFocused();
    expect(await counter(page, '__micStopped')).toBe(1);
    await panel(page).getByRole('button', { name: 'Try again' }).click();
    await expect(panel(page).getByRole('button', { name: 'Record' })).toBeFocused();
    expect(await counter(page, '__micAsked')).toBe(2);
    await panel(page).getByRole('button', { name: 'Close' }).click();
    // Both microphones let go: the first when the recorder failed, the second on Close.
    await expect.poll(() => counter(page, '__micStopped')).toBe(2);
  });

  test('a double press of Record starts one recorder', async ({ page, browserName }) => {
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    await open(page);
    if (!(await aacHere(page, browserName))) return;
    await recording(page).getByRole('button', { name: 'Record here' }).click();
    await panel(page).getByRole('button', { name: 'Use the microphone' }).click();
    await expect(panel(page).getByRole('button', { name: 'Record' })).toBeFocused();
    const before = await counter(page, '__encoders');
    await panel(page).getByRole('button', { name: 'Record' }).dblclick();
    await expect(panel(page).getByRole('status')).toHaveText('Recording');
    await page.waitForTimeout(1500);
    await expect(panel(page).getByRole('button', { name: 'Stop' })).toHaveCount(1);
    await stopTake(page);
    // One encoder (it is set up with the first sound, so counted once the take is made).
    expect(await counter(page, '__encoders')).toBe(before + 1);
  });

  test('an encoder that fails part-way says so and lets go of the microphone', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    await open(page);
    if (!(await aacHere(page, browserName))) return;
    await startTake(page);
    await page.waitForTimeout(800);
    await flag(page, '__failEncode');
    await expect(panel(page).getByRole('alert')).toHaveText(
      'The recording stopped unexpectedly. Try again.',
      {
        timeout: 10_000,
      },
    );
    await expect.poll(() => counter(page, '__micStopped')).toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: 'Save practice' })).toBeEnabled();
  });

  test('a microphone unplugged mid-take stops it and keeps what was recorded', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    await open(page);
    if (!(await aacHere(page, browserName))) return;
    await startTake(page);
    await page.waitForTimeout(1500);
    await unplug(page);
    await expect(panel(page).getByRole('status')).toHaveText(/^Your take, /, { timeout: 15_000 });
    await expect(panel(page).getByRole('alert')).toHaveText(
      'The microphone stopped (unplugged, or taken by another app). What was recorded until then is kept.',
    );
    await expect(panel(page).getByRole('button', { name: 'Keep this take' })).toBeEnabled();
  });

  test('a take that doesn’t fit the room left can’t be kept, and says why', async ({ page, browserName }) => {
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    await open(page, 'en', 1000);
    if (!(await aacHere(page, browserName))) return;
    await startTake(page);
    await page.waitForTimeout(1500);
    await stopTake(page);
    await expect(panel(page).getByRole('alert')).toHaveText(
      'There isn’t room for this take in the app’s storage. Remove a demo video or recording you no longer use, then try again.',
    );
    await expect(panel(page).getByRole('button', { name: 'Keep this take' })).toBeDisabled();
  });

  test('a trim that can’t be made keeps the whole take, and says so', async ({ page, browserName }) => {
    test.setTimeout(60_000);
    await fakeMicrophone(page, 'tone');
    await open(page);
    if (!(await aacHere(page, browserName))) return;
    await recording(page).getByRole('button', { name: 'Record here' }).click();
    await panel(page).getByRole('button', { name: 'Use the microphone' }).click();
    await level(page, 0);
    await panel(page).getByRole('button', { name: 'Record' }).click();
    await expect(panel(page).getByRole('status')).toHaveText('Recording');
    await page.waitForTimeout(1500);
    await level(page, 0.3);
    await page.waitForTimeout(1500);
    await level(page, 0);
    await page.waitForTimeout(1500);
    await stopTake(page);
    await flag(page, '__failTrim');
    await panel(page).getByRole('checkbox', { name: 'Trim the quiet at the start and end' }).check();
    await expect(
      panel(page).getByText('That couldn’t be trimmed. You can keep the whole take.'),
    ).toBeVisible();
    await expect(panel(page).getByRole('button', { name: 'Keep this take' })).toBeEnabled();
  });

  test('a take stops by itself at an hour', async ({ page, browserName }) => {
    test.setTimeout(60_000);
    await page.clock.install();
    await fakeMicrophone(page, 'tone');
    await open(page);
    if (!(await aacHere(page, browserName))) return;
    await startTake(page);
    // Sound reaching the encoder first (it is set up with the first samples), so the hour isn't
    // an empty take on a slow computer.
    await expect.poll(() => counter(page, '__encoders'), { timeout: 15_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    await page.clock.fastForward('01:00:01');
    await expect(panel(page).getByRole('status')).toHaveText(/^Your take, /, { timeout: 15_000 });
    await expect(panel(page).getByRole('alert')).toHaveText(
      'Recording stopped at one hour, the longest a take can be.',
    );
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
