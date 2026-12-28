import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, signIn, TEST_USER_ID } from './session';

// Voice notes from the feeling sheet (brief §8), with a stand-in microphone and recorder so the
// same tests run in Chromium and WebKit: who hears it, recording, the cap, cancel, a refused
// microphone, an interrupted recording, a sheet that can't be swiped away mid-recording, and a
// note that waits on the device until the connection is back.

test.use({ serviceWorkers: 'block' });

const json = (status: number, body: unknown) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface Mic {
  /** Record types the stand-in recorder supports. */
  types?: string[];
  /** The microphone's answer. */
  permission?: 'granted' | 'denied';
  /** How many bytes a recording comes to. */
  bytes?: number;
}

/** Replaces the browser's microphone and MediaRecorder before the app loads. */
async function standInMic(
  page: Page,
  { types = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'], permission = 'granted', bytes = 2048 }: Mic = {},
) {
  await page.addInitScript(
    ({ types, permission, bytes }) => {
      const w = window as unknown as Record<string, unknown>;
      w.__micOpen = 0;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: () => {
            if (permission === 'denied') return Promise.reject(new DOMException('no', 'NotAllowedError'));
            w.__micOpen = (w.__micOpen as number) + 1;
            let live = true;
            const track = Object.assign(new EventTarget(), {
              stop: () => {
                if (!live) return;
                live = false;
                w.__micOpen = (w.__micOpen as number) - 1;
              },
            });
            // Something else taking the microphone (a call, the screen locking) ends the track.
            w.__interrupt = () => {
              track.dispatchEvent(new Event('ended'));
            };
            return Promise.resolve({ getTracks: () => [track] });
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
          data.data = new Blob([new Uint8Array(bytes)], { type: this.mimeType });
          this.dispatchEvent(data);
          this.dispatchEvent(new Event('stop'));
        }
      }
      w.MediaRecorder = StandInRecorder;
    },
    { types, permission, bytes },
  );
}

interface Sent {
  feedback: Record<string, unknown>[];
  rows: Record<string, unknown>[];
  uploads: { path: string; type: string | null }[];
}

/** Today with one practice, a client who agreed to voice notes, and the voice-note endpoints. */
async function routeVoice(
  page: Page,
  { voiceConsent = true, upload = 'ok' }: { voiceConsent?: boolean; upload?: 'ok' | 'offline' } = {},
): Promise<{ sent: Sent; goOnline: () => void }> {
  const sent: Sent = { feedback: [], rows: [], uploads: [] };
  let uploads: 'ok' | 'offline' = upload;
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
        type: 'breathwork',
        title_en: 'Box breathing',
        title_es: 'Respiración cuadrada',
        instructions_en: 'Breathe in for four.',
        instructions_es: 'Inhala en cuatro.',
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
  await page.route(`${BACKEND}/rest/v1/feedback*`, (route) => {
    if (route.request().method() === 'POST')
      sent.feedback.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 201 });
  });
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
    json(200, voiceConsent ? [consent('health_data'), consent('voice_notes')] : [consent('health_data')]),
  );
  await page.route(`${BACKEND}/rest/v1/voice_notes*`, async (route) => {
    if (route.request().method() === 'GET') {
      const id = new URL(route.request().url()).searchParams.get('client_generated_id')?.replace('eq.', '');
      const row = sent.rows.find((r) => r.client_generated_id === id);
      return json(200, row ? { created_at: new Date().toISOString() } : null)(route);
    }
    if (route.request().method() !== 'POST') return route.abort();
    const row = route.request().postDataJSON() as Record<string, unknown>;
    if (sent.rows.some((r) => r.client_generated_id === row.client_generated_id))
      return json(409, { code: '23505', message: 'duplicate' })(route);
    sent.rows.push(row);
    return route.fulfill({ status: 201 });
  });
  await page.route(`${BACKEND}/storage/v1/object/voice-notes/**`, async (route) => {
    if (uploads === 'offline') return route.abort('internetdisconnected');
    const path = decodeURIComponent(
      new URL(route.request().url()).pathname.replace('/storage/v1/object/voice-notes/', ''),
    );
    const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
    const type =
      /Content-Type: (audio\/[a-z0-9]+)/i.exec(body)?.[1] ??
      route.request().headers()['content-type'] ??
      null;
    sent.uploads.push({ path, type });
    return json(200, { Key: `voice-notes/${path}`, Id: 'x' })(route);
  });
  return {
    sent,
    goOnline: () => {
      uploads = 'ok';
    },
  };
}

const PATH = new RegExp(
  `^${TEST_USER_ID}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.m4a$`,
);
const micOpen = (page: Page) => page.evaluate(() => (window as unknown as { __micOpen: number }).__micOpen);

/**
 * Stops the page's clock once the app has loaded, so only runFor moves it: recording times and the
 * sheet's timers don't depend on how loaded the machine is. (Paused before loading, the app would
 * wait on its timers.)
 */
async function stillClock(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}

async function openSheet(page: Page) {
  await page.goto('/today');
  const practice = page.getByRole('button', { name: 'Done: Box breathing' });
  await expect(practice).toBeVisible();
  // Still before the sheet opens, so its 5 s self-close never races a slow machine.
  await stillClock(page);
  await practice.click();
  await page.clock.runFor(1000); // the sheet rises 150 ms after the tick
  const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Steady' }).click({ trial: true }); // settled
  return sheet;
}

test.describe('Voice notes @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.clock.install();
  });

  test('the first tap says who hears it; the note is recorded, saved and sent to its own path', async ({
    page,
  }) => {
    await standInMic(page);
    const { sent } = await routeVoice(page);
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await expect(sheet.getByText('Only your coach hears this.', { exact: false })).toBeVisible();
    // Deciding holds the sheet open (it closes itself after 5 s untouched otherwise).
    await page.clock.runFor(8000);
    await sheet.getByRole('button', { name: 'Use the microphone' }).click();

    const recorder = sheet.getByRole('group', { name: 'Recording a voice note' });
    await expect(recorder.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    expect(await micOpen(page)).toBe(1);
    await page.clock.runFor(4200);
    await expect(recorder.getByText('0:04')).toBeVisible();
    await recorder.getByRole('button', { name: 'Send', exact: true }).click();

    await expect(sheet.getByRole('status')).toHaveText('Voice note saved. Your coach will hear it soon.');
    expect(await micOpen(page)).toBe(0);
    await expect.poll(() => sent.uploads.length).toBe(1);
    expect(sent.rows).toHaveLength(1);
    const row = sent.rows[0] ?? {};
    expect(row).toMatchObject({
      client_id: TEST_USER_ID,
      duration_sec: 4,
      mime_type: 'audio/mp4;codecs=mp4a.40.2',
      client_generated_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(row.storage_path).toMatch(PATH);
    expect(sent.uploads[0]).toEqual({ path: row.storage_path, type: 'audio/mp4' });

    // Allowed once on this device: later notes start straight away, without the explanation.
    expect(await page.evaluate(() => localStorage.getItem('grw-mic-asked'))).toBe('1');
  });

  test('a browser without MP4 recording sends Opus in WebM', async ({ page }) => {
    await standInMic(page, { types: ['audio/webm;codecs=opus', 'audio/webm'] });
    const { sent } = await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await page.clock.runFor(2500);
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => sent.uploads.length).toBe(1);
    expect(sent.rows[0]).toMatchObject({ mime_type: 'audio/webm;codecs=opus', duration_sec: 3 });
    expect(sent.rows[0]?.storage_path).toMatch(/\.webm$/);
    expect(sent.uploads[0]?.type).toBe('audio/webm');
  });

  test('recording stops at two minutes and sends what there is', async ({ page }) => {
    await standInMic(page);
    const { sent } = await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await expect(sheet.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await page.clock.runFor(121_000);
    await expect(sheet.getByRole('status')).toHaveText('Voice note saved. Your coach will hear it soon.');
    await expect.poll(() => sent.uploads.length).toBe(1);
    expect(sent.rows[0]).toMatchObject({ duration_sec: 120 });
    expect(await micOpen(page)).toBe(0);
  });

  test('cancel throws the recording away and frees the microphone; a slip under a second is not sent', async ({
    page,
  }) => {
    await standInMic(page);
    const { sent } = await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await page.clock.runFor(3000);
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    expect(await micOpen(page)).toBe(0);
    await expect(sheet.getByRole('button', { name: 'Record a voice note' })).toBeVisible();

    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveText(
      'That was a little short to send. Try again when you’re ready.',
    );
    expect(await micOpen(page)).toBe(0);
    expect(sent.rows).toEqual([]);
  });

  test('a refused microphone says how to turn it on, and nothing is sent', async ({ page }) => {
    await standInMic(page, { permission: 'denied' });
    const { sent } = await routeVoice(page);
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await sheet.getByRole('button', { name: 'Use the microphone' }).click();
    await expect(sheet.getByRole('status')).toHaveText(
      'The microphone is off for this app. You can turn it on in your browser or phone settings.',
    );
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet.getByRole('button', { name: 'Record a voice note' })).toBeVisible();
    expect(sent.rows).toEqual([]);
  });

  test('without consent to voice notes there is no microphone', async ({ page }) => {
    await standInMic(page);
    await routeVoice(page, { voiceConsent: false });
    const sheet = await openSheet(page);
    await expect(sheet.getByRole('button', { name: 'Add a note' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Record a voice note' })).toHaveCount(0);
  });

  test('offline, the note waits on the device and goes up once the connection is back', async ({ page }) => {
    await standInMic(page);
    const { sent, goOnline } = await routeVoice(page, { upload: 'offline' });
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await page.clock.runFor(5000);
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveText('Voice note saved. Your coach will hear it soon.');
    await expect.poll(() => sent.rows.length).toBe(1);
    expect(sent.uploads).toEqual([]);

    goOnline();
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await expect.poll(() => sent.uploads.length).toBe(1);
    // Sent again, the row was already there (23505): the same row, and its file.
    expect(sent.rows).toHaveLength(1);
    expect(sent.uploads[0]?.path).toBe(sent.rows[0]?.storage_path);
  });

  test('a recording something else stops can still be sent, as far as it got', async ({ page }) => {
    await standInMic(page);
    const { sent } = await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await expect(sheet.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await page.clock.runFor(6200);
    await page.evaluate(() => {
      (window as unknown as { __interrupt: () => void }).__interrupt();
    });
    await expect(sheet.getByRole('status')).toHaveText(
      'The recording stopped. You can send what there is, or cancel.',
    );
    expect(await micOpen(page)).toBe(0);
    await page.clock.runFor(10_000); // the clock stays where the recording stopped
    await expect(sheet.getByText('0:06')).toBeVisible();
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveText('Voice note saved. Your coach will hear it soon.');
    await expect.poll(() => sent.uploads.length).toBe(1);
    expect(sent.rows[0]).toMatchObject({ duration_sec: 6 });
  });

  test('mid-recording, Escape or a tap outside leaves the sheet and the recording alone', async ({
    page,
  }) => {
    await standInMic(page);
    await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await expect(sheet.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await page.keyboard.press('Escape');
    await page.mouse.click(10, 10);
    await page.clock.runFor(1000);
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    expect(await micOpen(page)).toBe(1);

    await sheet.getByRole('button', { name: 'Cancel' }).click();
    expect(await micOpen(page)).toBe(0);
    // Back to the record button, focus in the sheet (Cancel's button has gone): now Escape closes it.
    const record = sheet.getByRole('button', { name: 'Record a voice note' });
    await expect(record).toBeVisible();
    await record.focus();
    await page.keyboard.press('Escape');
    // The page's clock is still: move it on until the sheet's closing has run.
    await expect
      .poll(async () => {
        await page.clock.runFor(500);
        return sheet.isVisible();
      })
      .toBe(false);
  });

  test('a recording that captured nothing is not kept', async ({ page }) => {
    await standInMic(page, { bytes: 0 });
    const { sent } = await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await page.clock.runFor(3000);
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveText('Nothing was recorded. Try again in a moment.');
    expect(await micOpen(page)).toBe(0);
    expect(sent.rows).toEqual([]);
  });

  test('a note bigger than the bucket takes is not kept', async ({ page }) => {
    await standInMic(page, { bytes: 2 * 1024 * 1024 + 1 });
    const { sent } = await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await page.clock.runFor(3000);
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveText('That note is too big to send. Try a shorter one.');
    expect(sent.rows).toEqual([]);
  });

  test('a mood tapped mid-recording is picked, not saved: the recording carries on, then both go', async ({
    page,
  }) => {
    await standInMic(page);
    const { sent } = await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await expect(sheet.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await page.clock.runFor(2000);
    const steady = sheet.getByRole('button', { name: 'Steady' });
    await steady.click();
    await expect(steady).toHaveAttribute('aria-pressed', 'true');
    await page.clock.runFor(1000);
    await expect(sheet).toBeVisible();
    expect(await micOpen(page)).toBe(1);
    expect(sent.feedback).toEqual([]);

    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveText('Voice note saved. Your coach will hear it soon.');
    await expect.poll(() => sent.uploads.length).toBe(1);
    // Closing now saves the mood picked.
    await page.keyboard.press('Escape');
    await expect
      .poll(async () => {
        await page.clock.runFor(500);
        return sent.feedback.length;
      })
      .toBe(1);
    expect(sent.feedback[0]).toMatchObject({ mood: 3 });
  });
  test('a voice note sent from the sheet goes with the feeling picked after it, as its note', async ({
    page,
  }) => {
    await standInMic(page);
    const { sent } = await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await expect(sheet.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await page.clock.runFor(3000);
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveText('Voice note saved. Your coach will hear it soon.');
    await expect.poll(() => sent.uploads.length).toBe(1);
    // The note itself names no feeling (it can go before one is picked, or offline)...
    expect(sent.rows[0]?.feedback_id).toBeUndefined();
    // ...the feeling says a recording went with it, so it earns a note's points (DECISIONS 2026-12-28).
    await sheet.getByRole('button', { name: 'Light' }).click();
    await expect
      .poll(async () => {
        await page.clock.runFor(500);
        return sent.feedback.length;
      })
      .toBe(1);
    expect(sent.feedback[0]).toMatchObject({ mood: 4, note: null, spoken: true });
  });

  test('a voice note kept on the device to go up later is already the feeling’s note', async ({ page }) => {
    await standInMic(page);
    const { sent } = await routeVoice(page, { upload: 'offline' });
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await expect(sheet.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await page.clock.runFor(3000);
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveText('Voice note saved. Your coach will hear it soon.');
    await sheet.getByRole('button', { name: 'Light' }).click();
    await expect
      .poll(async () => {
        await page.clock.runFor(500);
        return sent.feedback.length;
      })
      .toBe(1);
    // Nothing waited on its file (DECISIONS 2026-12-28): the database keeps the flag only with consent.
    expect(sent.uploads).toEqual([]);
    expect(sent.feedback[0]).toMatchObject({ mood: 4, note: null, spoken: true });
  });

  test('a mood picked during a recording stays pressed once the note has gone, until it is saved', async ({
    page,
  }) => {
    await standInMic(page);
    const { sent } = await routeVoice(page);
    await page.addInitScript(() => {
      localStorage.setItem('grw-mic-asked', '1');
    });
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Record a voice note' }).click();
    await expect(sheet.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await page.clock.runFor(2000);
    const steady = sheet.getByRole('button', { name: 'Steady' });
    await steady.click();
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveText('Voice note saved. Your coach will hear it soon.');
    await expect(steady).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'false');
    expect(sent.feedback).toEqual([]);
  });

  test('a feeling with no recording says nothing of one', async ({ page }) => {
    await standInMic(page);
    const { sent } = await routeVoice(page);
    const sheet = await openSheet(page);
    await sheet.getByRole('button', { name: 'Steady' }).click();
    await expect
      .poll(async () => {
        await page.clock.runFor(500);
        return sent.feedback.length;
      })
      .toBe(1);
    expect(sent.feedback[0]).toMatchObject({ mood: 3 });
    expect(sent.feedback[0]).not.toHaveProperty('spoken');
  });
});
