import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, signIn, TEST_USER_ID } from './session';

// Video notes from the feeling sheet (DECISIONS 2026-12-28), with a stand-in camera and recorder so
// the same tests run in Chromium and WebKit: their own consent asked first, the preview with Switch
// camera, the seconds left, the 30-second cap, Cancel, a refused camera, and a video sent to its own
// bucket and path.

test.use({ serviceWorkers: 'block' });

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface Camera {
  /** Record types the stand-in recorder supports. */
  types?: string[];
  /** The camera's answer. */
  permission?: 'granted' | 'denied';
  /** How many cameras the device has. */
  cameras?: number;
}

/** Replaces the browser's camera and MediaRecorder before the app loads. */
async function standInCamera(
  page: Page,
  { types = ['video/mp4', 'audio/mp4'], permission = 'granted', cameras = 2 }: Camera = {},
) {
  await page.addInitScript(
    ({ types, permission, cameras }) => {
      const w = window as unknown as Record<string, unknown>;
      w.__cameraOpen = 0;
      w.__facing = [];
      // A preview takes any stream the stand-in camera gives.
      Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
        configurable: true,
        get() {
          return (this as { __src?: unknown }).__src ?? null;
        },
        set(value: unknown) {
          (this as { __src?: unknown }).__src = value;
        },
      });
      HTMLMediaElement.prototype.play = () => Promise.resolve();
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          enumerateDevices: () =>
            Promise.resolve(
              Array.from({ length: cameras }, (_, i) => ({ kind: 'videoinput', deviceId: String(i) })),
            ),
          getUserMedia: (asked: { video: { facingMode: string } }) => {
            if (permission === 'denied') return Promise.reject(new DOMException('no', 'NotAllowedError'));
            (w.__facing as string[]).push(asked.video.facingMode);
            w.__cameraOpen = (w.__cameraOpen as number) + 1;
            w.__opened = ((w.__opened as number | undefined) ?? 0) + 1;
            let live = true;
            const track = () =>
              Object.assign(new EventTarget(), {
                stop: () => {
                  if (!live) return;
                  live = false;
                  w.__cameraOpen = (w.__cameraOpen as number) - 1;
                },
              });
            const tracks = [track(), track()];
            return Promise.resolve({ getTracks: () => tracks });
          },
        },
      });
      class StandInRecorder extends EventTarget {
        static isTypeSupported(type: string) {
          return types.includes(type);
        }
        mimeType: string;
        state = 'inactive';
        constructor(_stream: unknown, options: { mimeType: string }) {
          super();
          this.mimeType = options.mimeType;
        }
        start() {
          this.state = 'recording';
        }
        stop() {
          if (this.state === 'inactive') return;
          this.state = 'inactive';
          const data = new Event('dataavailable') as Event & { data: Blob };
          data.data = new Blob([new Uint8Array(4096)], { type: this.mimeType });
          this.dispatchEvent(data);
          this.dispatchEvent(new Event('stop'));
        }
      }
      w.MediaRecorder = StandInRecorder;
    },
    { types, permission, cameras },
  );
}

interface Sent {
  consents: Record<string, unknown>[];
  rows: Record<string, unknown>[];
  uploads: { bucket: string; path: string }[];
}

/** Today with one practice, and the consent and note endpoints. */
async function routeVideo(
  page: Page,
  {
    videoConsent = false,
    videos,
    consentHeld,
  }: {
    videoConsent?: boolean;
    /** When the client's earlier videos were sent: answers the count asked for before the camera opens. */
    videos?: string[];
    /** The consent's answer waits for this. */
    consentHeld?: Promise<void>;
  } = {},
): Promise<Sent> {
  const sent: Sent = { consents: [], rows: [], uploads: [] };
  await blockBackend(page);
  await page.route(
    `${BACKEND}/rest/v1/profiles*`,
    json(200, { full_name: 'Ana López', timezone: 'Europe/London' }),
  );
  await page.route(`${BACKEND}/rest/v1/programmes*`, json(200, []));
  await page.route(
    `${BACKEND}/rest/v1/rpc/todays_items`,
    json(200, [
      {
        item_id: 'a',
        programme_id: 'p1',
        practice_id: 'pr-a',
        type: 'mobility',
        title_en: 'Hip circles',
        title_es: 'Círculos de cadera',
        instructions_en: 'Slow circles.',
        instructions_es: 'Círculos lentos.',
        duration_min: 5,
        media_url: null,
        time_of_day: 'morning',
        sort_order: 1,
        cadence: 'daily',
        status: null,
        rest_day: false,
      },
    ]),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, json(200, {}));
  await page.route(`${BACKEND}/rest/v1/completions*`, json(200, { id: 7 }));
  await page.route(`${BACKEND}/rest/v1/feedback*`, (route) => route.fulfill({ status: 201 }));
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json(200, { reminders_enabled: true, theme: 'system' }),
  );
  const consent = (kind: string) => ({
    kind,
    granted: true,
    policy_version: '2026-12',
    granted_at: '2026-12-01T09:00:00Z',
    withdrawn_at: null,
  });
  await page.route(
    `${BACKEND}/rest/v1/current_consents*`,
    json(200, [consent('health_data'), ...(videoConsent ? [consent('video_notes')] : [])]),
  );
  await page.route(`${BACKEND}/rest/v1/consents*`, async (route) => {
    if (route.request().method() !== 'POST') return route.abort();
    sent.consents.push(route.request().postDataJSON() as Record<string, unknown>);
    await consentHeld;
    return route.fulfill({ status: 201 });
  });
  await page.route(`${BACKEND}/rest/v1/voice_notes*`, async (route) => {
    if (route.request().method() === 'GET' && videos) {
      return json(
        200,
        videos.map((created_at, i) => ({ client_generated_id: `v${String(i)}`, created_at })),
      )(route);
    }
    if (route.request().method() !== 'POST') return route.abort();
    sent.rows.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 201 });
  });
  await page.route(`${BACKEND}/storage/v1/object/**`, async (route) => {
    const [bucket = '', ...rest] = decodeURIComponent(
      new URL(route.request().url()).pathname.replace('/storage/v1/object/', ''),
    ).split('/');
    const path = rest.join('/');
    sent.uploads.push({ bucket, path });
    return json(200, { Key: `${bucket}/${path}`, Id: 'x' })(route);
  });
  return sent;
}

const cameraOpen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __cameraOpen: number }).__cameraOpen);

async function openSheet(page: Page) {
  await page.goto('/today');
  const practice = page.getByRole('button', { name: 'Done: Hip circles' });
  await expect(practice).toBeVisible();
  // Still before the sheet opens, so its 5 s self-close never races a slow machine.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await practice.click();
  await page.clock.runFor(1000);
  const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Steady' }).click({ trial: true }); // settled
  return sheet;
}

const PATH = new RegExp(
  `^${TEST_USER_ID}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.mp4$`,
);

test.describe('Video notes @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.clock.install();
  });

  test('asks its own consent first, then records and sends the video to its own bucket', async ({ page }) => {
    await standInCamera(page);
    const sent = await routeVideo(page);
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a video' }).click();
    const ask = sheet.getByRole('group', { name: 'Record a video' });
    await expect(ask.getByText('Only your coach sees it', { exact: false })).toBeVisible();
    // Deciding holds the sheet open.
    await page.clock.runFor(8000);
    expect(await cameraOpen(page)).toBe(0); // nothing opens before the client agrees
    await ask.getByRole('button', { name: 'I agree, open the camera' }).click();
    await expect.poll(() => sent.consents.length).toBe(1);
    expect(sent.consents[0]).toMatchObject({ user_id: TEST_USER_ID, kind: 'video_notes', granted: true });

    const preview = sheet.getByRole('group', { name: 'Camera' });
    await expect(preview.getByRole('button', { name: 'Start recording' })).toBeVisible();
    expect(await cameraOpen(page)).toBe(1);
    // The sheet holds only the camera's steps, its first control focused and in view.
    await expect(preview.getByRole('button', { name: 'Start recording' })).toBeFocused();
    await expect(preview.getByRole('button', { name: 'Start recording' })).toBeInViewport();
    await expect(sheet.getByRole('button', { name: 'Steady' })).toHaveCount(0);
    // Two cameras: the client can turn to the one behind, to show where it hurts.
    await preview.getByRole('button', { name: 'Switch camera' }).click();
    await expect(preview.getByRole('button', { name: 'Start recording' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __facing: string[] }).__facing)).toEqual([
      'user',
      'environment',
    ]);
    expect(await cameraOpen(page)).toBe(1);

    await preview.getByRole('button', { name: 'Start recording' }).click();
    const recording = sheet.getByRole('group', { name: 'Recording a video' });
    await expect(recording.getByText('30 seconds left')).toBeVisible();
    await page.clock.runFor(6200);
    await expect(recording.getByText('24 seconds left')).toBeVisible();
    await recording.getByRole('button', { name: 'Send', exact: true }).click();

    await expect(sheet.getByRole('status')).toHaveText('Video saved. Your coach will see it soon.');
    expect(await cameraOpen(page)).toBe(0);
    await expect.poll(() => sent.uploads.length).toBe(1);
    expect(sent.rows).toHaveLength(1);
    const row = sent.rows[0] ?? {};
    expect(row).toMatchObject({ client_id: TEST_USER_ID, duration_sec: 6, mime_type: 'video/mp4' });
    expect(row).not.toHaveProperty('feedback_id');
    expect(row.storage_path).toMatch(PATH);
    expect(sent.uploads[0]).toEqual({ bucket: 'video-notes', path: row.storage_path });
  });

  test('a video sent from the sheet goes with the feeling picked after it, as its note', async ({ page }) => {
    await standInCamera(page, { cameras: 1 });
    const sent = await routeVideo(page, { videoConsent: true });
    const feedback: Record<string, unknown>[] = [];
    await page.route(`${BACKEND}/rest/v1/feedback*`, (route) => {
      if (route.request().method() === 'POST')
        feedback.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ status: 201 });
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a video' }).click();
    await sheet.getByRole('button', { name: 'Open the camera' }).click();
    await sheet
      .getByRole('group', { name: 'Camera' })
      .getByRole('button', { name: 'Start recording' })
      .click();
    await page.clock.runFor(4200);
    await sheet
      .getByRole('group', { name: 'Recording a video' })
      .getByRole('button', { name: 'Send', exact: true })
      .click();
    await expect(sheet.getByRole('status')).toHaveText('Video saved. Your coach will see it soon.');
    await expect.poll(() => sent.uploads.length).toBe(1);
    // The video names no feeling; the feeling says a recording went with it (DECISIONS 2026-12-28).
    expect(sent.rows[0]).not.toHaveProperty('feedback_id');
    await sheet.getByRole('button', { name: 'Steady' }).click();
    await expect
      .poll(async () => {
        await page.clock.runFor(500);
        return feedback.length;
      })
      .toBe(1);
    expect(feedback[0]).toMatchObject({ mood: 3, note: null, spoken: true });
  });

  test('at 30 seconds it sends what there is', async ({ page }) => {
    await standInCamera(page, { cameras: 1 });
    const sent = await routeVideo(page, { videoConsent: true });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a video' }).click();
    await sheet.getByRole('button', { name: 'Open the camera' }).click();
    const preview = sheet.getByRole('group', { name: 'Camera' });
    // One camera: nothing to switch to.
    await expect(preview.getByRole('button', { name: 'Start recording' })).toBeVisible();
    await expect(preview.getByRole('button', { name: 'Switch camera' })).toHaveCount(0);
    await preview.getByRole('button', { name: 'Start recording' }).click();
    const recording = sheet.getByRole('group', { name: 'Recording a video' });
    await expect(recording.getByRole('button', { name: 'Send', exact: true })).toBeFocused();
    await page.clock.runFor(29_200);
    await expect(recording.getByText('1 second left', { exact: true })).toBeVisible();
    await page.clock.runFor(1_800);
    await expect(sheet.getByRole('status')).toHaveText('Video saved. Your coach will see it soon.');
    await expect.poll(() => sent.rows.length).toBe(1);
    expect(sent.rows[0]).toMatchObject({ duration_sec: 30 });
    expect(sent.consents).toEqual([]); // agreed before: not asked again
    expect(await cameraOpen(page)).toBe(0);
  });

  test('Cancel turns the camera off and keeps nothing', async ({ page }) => {
    await standInCamera(page);
    const sent = await routeVideo(page, { videoConsent: true });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a video' }).click();
    await sheet.getByRole('button', { name: 'Open the camera' }).click();
    await sheet.getByRole('button', { name: 'Start recording' }).click();
    await page.clock.runFor(3000);
    await sheet
      .getByRole('group', { name: 'Recording a video' })
      .getByRole('button', { name: 'Cancel' })
      .click();
    await expect(sheet.getByRole('button', { name: 'Record a video' })).toBeFocused();
    await expect(sheet.getByRole('button', { name: 'Steady' })).toBeVisible();
    expect(await cameraOpen(page)).toBe(0);
    await page.clock.runFor(2000);
    expect(sent.rows).toEqual([]);
    expect(sent.uploads).toEqual([]);
  });

  test('closing the sheet while the consent saves opens no camera', async ({ page }) => {
    await standInCamera(page);
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const sent = await routeVideo(page, { consentHeld: held });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a video' }).click();
    await sheet.getByRole('button', { name: 'I agree, open the camera' }).click();
    await expect.poll(() => sent.consents.length).toBe(1);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    answer();
    await page.clock.runFor(2000);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __opened?: number }).__opened ?? 0))
      .toBe(0);
    expect(await cameraOpen(page)).toBe(0);
  });

  test('closing the sheet with the camera open turns it off', async ({ page }) => {
    await standInCamera(page);
    await routeVideo(page, { videoConsent: true });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a video' }).click();
    await sheet.getByRole('button', { name: 'Open the camera' }).click();
    await expect(sheet.getByRole('button', { name: 'Start recording' })).toBeVisible();
    expect(await cameraOpen(page)).toBe(1);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    expect(await cameraOpen(page)).toBe(0);
  });

  test('with the day’s videos sent it says so and never opens the camera', async ({ page }) => {
    await standInCamera(page);
    const now = await page.evaluate(() => Date.now());
    const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
    const sent = await routeVideo(page, {
      videoConsent: true,
      videos: [hoursAgo(1), hoursAgo(2), hoursAgo(5)],
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a video' }).click();
    await expect(sheet.getByText('That’s all the videos for now', { exact: false })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Open the camera' })).toHaveCount(0);
    expect(await cameraOpen(page)).toBe(0);
    expect(sent.uploads).toEqual([]);
  });

  test('a refused camera says where to turn it on', async ({ page }) => {
    await standInCamera(page, { permission: 'denied' });
    await routeVideo(page, { videoConsent: true });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a video' }).click();
    await sheet.getByRole('button', { name: 'Open the camera' }).click();
    await expect(sheet.getByText('The camera is off for this app.', { exact: false })).toBeVisible();
  });

  test('a browser that can record only audio offers no video', async ({ page }) => {
    await standInCamera(page, { types: ['audio/mp4'] });
    await routeVideo(page, { videoConsent: true });
    const sheet = await openSheet(page);
    await expect(sheet.getByRole('button', { name: 'Steady' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Record a video' })).toHaveCount(0);
  });
});
