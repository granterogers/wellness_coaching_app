import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { COACH_ID, coachSession, json, openSignedIn, routeCoach, type Factor } from './coach';
import { BACKEND, blockBackend, signIn, TEST_USER_ID } from './session';

// Profile photos (DECISIONS 2026-12-29): the client adds, changes and removes theirs in Me, and the
// coach sees it (or the client's initial) on the roster and the client's page. Who may read and
// write which file is tested in pgTAP (063, 030); here every Supabase call is routed.

test.use({ serviceWorkers: 'block' });

const PHOTO_URL = `${BACKEND}/storage/v1/object/profile-photos`;
const pathOf = (who: string, n: number) =>
  `${who}/a1b2c3d4-0001-4000-8000-${String(n).padStart(12, '0')}.jpg`;
const FILE_NAME = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/;

/** A picture made in the page (a canvas: a sage band on saffron), as the browser's file chooser would give it. */
async function picture(page: Page, width: number, height: number, type: 'image/png' | 'image/jpeg') {
  const data = await page.evaluate(
    ([w, h, t]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ctx.fillStyle = 'rgb(227 166 62)';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgb(63 95 74)';
      ctx.fillRect(w / 4, 0, w / 2, h);
      return canvas.toDataURL(t).split(',')[1] ?? '';
    },
    [width, height, type] as const,
  );
  return Buffer.from(data, 'base64');
}

/** How a JPEG's first frame says it is sized (its SOF0/SOF2 marker). */
function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1] ?? 0;
    const length = bytes.readUInt16BE(i + 2);
    if (marker === 0xc0 || marker === 0xc2)
      return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    i += 2 + length;
  }
  return null;
}

/** The bytes of the photo Me shows: the one just made on the device, before any download. */
async function shown(page: Page): Promise<Buffer> {
  const data = await page
    .locator('main .avatar img')
    .first()
    .evaluate(async (img: HTMLImageElement) => {
      const buffer = await (await fetch(img.src)).arrayBuffer();
      return Array.from(new Uint8Array(buffer));
    });
  return Buffer.from(data);
}

/** A JPEG made in the page, saffron above and forest below (each half of its stored height). */
async function halves(page: Page, width: number, height: number) {
  const data = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ctx.fillStyle = 'rgb(227 166 62)';
      ctx.fillRect(0, 0, w, h / 2);
      ctx.fillStyle = 'rgb(63 95 74)';
      ctx.fillRect(0, h / 2, w, h / 2);
      return canvas.toDataURL('image/jpeg', 0.95).split(',')[1] ?? '';
    },
    [width, height] as const,
  );
  return Buffer.from(data, 'base64');
}

/**
 * The JPEG with an EXIF block saying "turn 90° clockwise to show" (Orientation 6), as a phone held
 * upright saves a photo: the block replaces the JFIF header after the start of the image.
 */
function turnedClockwise(jpeg: Buffer): Buffer {
  // Big-endian TIFF, its first IFD at 8, holding one entry: Orientation (0x0112), a SHORT, 6.
  const tiff = Buffer.from('4d4d002a00000008' + '0001' + '011200030000000100060000' + '00000000', 'hex');
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(payload.length + 2, 2);
  // Skip the canvas's own APP0 (JFIF), if any.
  let rest = jpeg.subarray(2);
  if (rest[0] === 0xff && rest[1] === 0xe0) rest = rest.subarray(2 + rest.readUInt16BE(2));
  return Buffer.concat([jpeg.subarray(0, 2), app1, payload, rest]);
}

/** The colour of Me's photo at (x, y), read back through a canvas in the page. */
async function colourAt(page: Page, x: number, y: number): Promise<number[]> {
  return page
    .locator('main .avatar img')
    .first()
    .evaluate(
      async (img: HTMLImageElement, [px, py]) => {
        const bitmap = await createImageBitmap(await (await fetch(img.src)).blob());
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
        ctx.drawImage(bitmap, 0, 0);
        return Array.from(ctx.getImageData(px, py, 1, 1).data.slice(0, 3));
      },
      [x, y] as const,
    );
}

const near = (got: number[], want: number[]) => got.every((v, i) => Math.abs(v - (want[i] ?? 0)) <= 24);
const SAFFRON = [227, 166, 62];
const FOREST = [63, 95, 74];

/** Whether a JPEG holds an EXIF (APP1) block: it never should. */
const hasExif = (bytes: Buffer) => bytes.includes(Buffer.from('Exif\0\0', 'latin1'));

/**
 * The file in an upload: storage-js sends a Blob as multipart form data, the file as its last part
 * with its own type.
 */
function filePart(body: Buffer): { type: string; bytes: Buffer } {
  const boundary = body.subarray(0, body.indexOf('\r\n'));
  const parts: Buffer[] = [];
  let at = 0;
  while ((at = body.indexOf(boundary, at)) !== -1) {
    const next = body.indexOf(boundary, at + boundary.length);
    if (next === -1) break;
    parts.push(body.subarray(at + boundary.length + 2, next - 2));
    at = next;
  }
  const file = parts.at(-1) ?? Buffer.alloc(0);
  const split = file.indexOf('\r\n\r\n');
  const head = file.subarray(0, split).toString('latin1');
  return { type: /content-type:\s*([^\r\n]+)/i.exec(head)?.[1] ?? '', bytes: file.subarray(split + 4) };
}

interface Server {
  avatar_path: string | null;
  files: Map<string, Buffer>;
  uploads: { path: string; type: string; bytes: Buffer }[];
  removed: string[][];
  set: (string | null)[];
}

/** Routes Me's reads, and the photo's upload, `set_my_photo` and removal, keeping the server's state. */
async function routeMe(
  page: Page,
  { avatar = null as string | null, files = new Map<string, Buffer>() } = {},
) {
  const server: Server = { avatar_path: avatar, files, uploads: [], removed: [], set: [] };
  await blockBackend(page);
  await page.route(`${BACKEND}/rest/v1/profiles*`, (route) =>
    json(200, {
      full_name: 'Ana López',
      locale: 'en',
      timezone: 'Europe/London',
      reminder_time: '08:00:00',
      avatar_path: server.avatar_path,
    })(route),
  );
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    json(200, { reminders_enabled: true, theme: 'system' }),
  );
  await page.route(`${BACKEND}/rest/v1/current_consents*`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/rpc/my_calendar_feed*`, json(200, null));
  await page.route(`${BACKEND}/rest/v1/rpc/set_my_photo`, async (route) => {
    const { path } = route.request().postDataJSON() as { path: string | null };
    server.set.push(path);
    if (path !== null && !server.files.has(path))
      return json(400, { code: '22023', message: 'no such file' })(route);
    const before = server.avatar_path;
    server.avatar_path = path;
    await json(200, before)(route);
  });
  await page.route(`${PHOTO_URL}/**`, async (route) => {
    const req = route.request();
    const path = decodeURIComponent(
      new URL(req.url()).pathname.replace('/storage/v1/object/profile-photos/', ''),
    );
    if (req.method() === 'POST') {
      const { type, bytes } = filePart(req.postDataBuffer() ?? Buffer.alloc(0));
      server.uploads.push({ path, type, bytes });
      server.files.set(path, bytes);
      return json(200, { Key: `profile-photos/${path}`, Id: 'x' })(route);
    }
    const file = server.files.get(path);
    if (!file)
      return json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })(route);
    await route.fulfill({ status: 200, contentType: 'image/jpeg', body: file });
  });
  await page.route(PHOTO_URL, async (route) => {
    // A removal: DELETE with the paths in its body.
    const { prefixes } = route.request().postDataJSON() as { prefixes: string[] };
    server.removed.push(prefixes);
    for (const p of prefixes) server.files.delete(p);
    await json(
      200,
      prefixes.map((name) => ({ name })),
    )(route);
  });
  return server;
}

const avatarOf = (page: Page) => page.locator('main .avatar').first();

test.describe('A profile photo in Me @core', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('without a photo, the initial shows; a picture becomes a small square JPEG, with no EXIF', async ({
    page,
  }) => {
    const server = await routeMe(page);
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 2, name: 'Ana López' })).toBeVisible();
    await expect(avatarOf(page)).toHaveAttribute('data-initial', 'A');
    await expect(avatarOf(page).locator('img')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove photo' })).toHaveCount(0);
    await expect(page.getByText('Only you and your coach see your photo.')).toBeVisible();

    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Add a photo' }).click();
    const file = await chooser;
    expect(file.isMultiple()).toBe(false);
    await file.setFiles({
      name: 'IMG_0001.png',
      mimeType: 'image/png',
      buffer: await picture(page, 1200, 900, 'image/png'),
    });

    await expect(page.getByText('Photo saved.')).toBeVisible();
    await expect(avatarOf(page).locator('img')).toHaveAttribute('src', /^blob:/);
    await expect(avatarOf(page)).not.toHaveAttribute('data-initial');
    await expect(page.getByRole('button', { name: 'Change photo' })).toBeVisible();
    // The button was disabled while it saved; focus comes back to it, never left on the page.
    await expect(page.getByRole('button', { name: 'Change photo' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Remove photo' })).toBeVisible();

    expect(server.uploads).toHaveLength(1);
    const [upload] = server.uploads;
    expect(upload?.path).toMatch(FILE_NAME);
    expect(upload?.path.startsWith(`${TEST_USER_ID}/`)).toBe(true);
    expect(upload?.type).toBe('image/jpeg');
    // The photo as made on the device (WebKit hands Playwright a multipart body without its file).
    const bytes = await shown(page);
    expect([...bytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect(bytes.length).toBeLessThan(512 * 1024);
    // The centred square, at 512 a side.
    expect(jpegSize(bytes)).toEqual({ width: 512, height: 512 });
    expect(hasExif(bytes)).toBe(false);
    expect(server.set).toEqual([upload?.path]);
    // The first photo replaced none, so nothing was removed.
    expect(server.removed).toEqual([]);

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations).toEqual([]);
  });

  test('a stored photo shows; changing it removes the old file; removing asks first', async ({ page }) => {
    const before = pathOf(TEST_USER_ID, 1);
    const server = await routeMe(page, {
      avatar: before,
      files: new Map([[before, Buffer.alloc(0)]]),
    });
    // The stored photo, a real JPEG made in a page first.
    await page.goto('/e2e-seed');
    server.files.set(before, await picture(page, 512, 512, 'image/jpeg'));
    await page.goto('/me');
    await expect(avatarOf(page).locator('img')).toHaveAttribute('src', /^blob:/);
    await expect(page.getByRole('button', { name: 'Add a photo' })).toHaveCount(0);

    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Change photo' }).click();
    await (
      await chooser
    ).setFiles({
      name: 'portrait.jpg',
      mimeType: 'image/jpeg',
      buffer: await picture(page, 300, 400, 'image/jpeg'),
    });
    await expect(page.getByText('Photo saved.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change photo' })).toBeFocused();
    const added = server.uploads[0]?.path ?? '';
    expect(added).not.toBe(before);
    // A small picture is never scaled up.
    expect(jpegSize(await shown(page))).toEqual({ width: 300, height: 300 });
    await expect.poll(() => server.removed).toEqual([[before]]);

    // Removing asks first, and can be kept.
    await page.getByRole('button', { name: 'Remove photo' }).click();
    const question = page.getByText('Remove your photo? Your initial will show instead.');
    await expect(question).toBeFocused();
    await page.getByRole('button', { name: 'Keep it' }).click();
    await expect(question).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change photo' })).toBeFocused();
    // Escape keeps it too.
    await page.getByRole('button', { name: 'Remove photo' }).click();
    await expect(question).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change photo' })).toBeFocused();
    expect(server.set).toEqual([added]);

    await page.getByRole('button', { name: 'Remove photo' }).click();
    await page.getByRole('button', { name: 'Yes, remove it' }).click();
    await expect(page.getByText('Photo removed.')).toBeVisible();
    await expect(avatarOf(page)).toHaveAttribute('data-initial', 'A');
    await expect(avatarOf(page).locator('img')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add a photo' })).toBeFocused();
    expect(server.set).toEqual([added, null]);
    await expect.poll(() => server.removed).toEqual([[before], [added]]);
  });

  test('a photo taken with the phone upright (EXIF Orientation 6) is stored the right way up', async ({
    page,
  }) => {
    const server = await routeMe(page);
    await page.goto('/me');
    // Stored 400 × 200, saffron above forest; shown upright it is 200 × 400, forest on the left.
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Add a photo' }).click();
    await (
      await chooser
    ).setFiles({
      name: 'IMG_0002.JPG',
      mimeType: 'image/jpeg',
      buffer: turnedClockwise(await halves(page, 400, 200)),
    });
    await expect(page.getByText('Photo saved.')).toBeVisible();
    expect(server.uploads).toHaveLength(1);
    const bytes = await shown(page);
    expect(jpegSize(bytes)).toEqual({ width: 200, height: 200 });
    expect(hasExif(bytes)).toBe(false);
    // Upright: forest on the left, saffron on the right (not saffron above, as stored).
    expect(near(await colourAt(page, 20, 100), FOREST)).toBe(true);
    expect(near(await colourAt(page, 180, 100), SAFFRON)).toBe(true);
    expect(near(await colourAt(page, 100, 20), SAFFRON) && near(await colourAt(page, 100, 180), FOREST)).toBe(
      false,
    );
  });

  test('a file that isn’t a picture is refused calmly, and nothing is sent', async ({ page }) => {
    const server = await routeMe(page);
    await page.goto('/me');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Add a photo' }).click();
    await (
      await chooser
    ).setFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    await expect(page.getByText('That file can’t be used as a photo. Try a JPEG or PNG.')).toBeVisible();
    expect(server.uploads).toEqual([]);
    expect(server.set).toEqual([]);
  });

  test('offline, the photo waits for a connection and says so', async ({ page, context }) => {
    await routeMe(page);
    await page.goto('/me');
    await expect(page.getByRole('button', { name: 'Add a photo' })).toBeEnabled();
    await context.setOffline(true);
    await expect(page.getByRole('button', { name: 'Add a photo' })).toBeDisabled();
    await expect(page.getByText('You’re offline. Connect to change your photo.')).toHaveCount(1);
    await context.setOffline(false);
    await expect(page.getByRole('button', { name: 'Add a photo' })).toBeEnabled();
  });

  test('in Spanish', async ({ page }) => {
    await routeMe(page);
    await page.goto('/me?lang=es');
    await expect(page.getByRole('button', { name: 'Añadir una foto' })).toBeVisible();
    await expect(page.getByText('Solo tú y tu coach ven tu foto.')).toBeVisible();
  });
});

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const ANA = '11111111-1111-4111-8111-0000000000a1';
const LEO = '11111111-1111-4111-8111-0000000000b2';
const TODAY = new Date().toISOString().slice(0, 10);
const row = (client_id: string, full_name: string, avatar_path: string | null) => ({
  coach_id: COACH_ID,
  client_id,
  full_name,
  timezone: 'UTC',
  status: 'active',
  invited_at: `${TODAY}T08:00:00Z`,
  started_on: TODAY,
  today: TODAY,
  programme_id: null,
  programme_starts_on: null,
  programme_ends_on: null,
  health_consent: true,
  sees_logs: true,
  last_active_at: null,
  days: [],
  unheard_voice_notes: 0,
  health_updated: false,
  avatar_path,
});
const ROWS = [row(ANA, 'Ana Ruiz', pathOf(ANA, 1)), row(LEO, 'Leo Park', null)];

/** The coach at AAL2, with the roster's rows and what the client's page reads. */
async function routeCoachPhotos(page: Page) {
  await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
  const asked: string[] = [];
  await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, async (route) => {
    const url = new URL(route.request().url());
    asked.push(url.searchParams.get('select') ?? '');
    const id = url.searchParams.get('client_id')?.replace('eq.', '');
    await json(200, id ? ROWS.filter((r) => r.client_id === id) : ROWS)(route);
  });
  for (const table of ['programmes', 'rest_days', 'feedback', 'voice_notes', 'reflections'])
    await page.route(`${BACKEND}/rest/v1/${table}*`, json(200, []));
  await page.route(`${BACKEND}/rest/v1/rpc/week_items`, json(200, []));
  const photo = await (async () => {
    // A real JPEG for Ana's photo, made in a page.
    await page.goto('/e2e-seed');
    return picture(page, 64, 64, 'image/jpeg');
  })();
  const downloads: string[] = [];
  await page.route(`${PHOTO_URL}/**`, async (route: Route) => {
    const path = decodeURIComponent(
      new URL(route.request().url()).pathname.replace('/storage/v1/object/profile-photos/', ''),
    );
    downloads.push(`${route.request().method()} ${path}`);
    if (path === pathOf(ANA, 1)) await route.fulfill({ status: 200, contentType: 'image/jpeg', body: photo });
    else await json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })(route);
  });
  return { asked, downloads };
}

test.describe('The coach sees a client’s photo @core', () => {
  test('on the roster: the photo, or the initial; the name is still the link’s whole name', async ({
    page,
  }) => {
    const { asked, downloads } = await routeCoachPhotos(page);
    await openSignedIn(page, coachSession('aal2', FACTORS));
    const table = page.getByRole('table');
    const ana = table.getByRole('link', { name: 'Ana Ruiz', exact: true });
    const leo = table.getByRole('link', { name: 'Leo Park', exact: true });
    await expect(ana).toBeVisible();
    await expect(ana.locator('.avatar img')).toHaveAttribute('src', /^blob:/);
    await expect(leo.locator('.avatar')).toHaveAttribute('data-initial', 'L');
    await expect(leo.locator('.avatar img')).toHaveCount(0);
    expect(asked.every((select) => select.includes('avatar_path'))).toBe(true);
    // Only the photo there is was asked for, with the coach's own session (no link was made).
    expect(downloads).toEqual([`GET ${pathOf(ANA, 1)}`]);

    // The client's page: the photo beside their name, already here (fetched once for the page).
    await ana.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz' })).toBeVisible();
    await expect(page.locator('.client-head .avatar img')).toHaveAttribute('src', /^blob:/);
    expect(downloads).toEqual([`GET ${pathOf(ANA, 1)}`]);
  });

  test('a client without a photo shows their initial on their page', async ({ page }) => {
    await routeCoachPhotos(page);
    await openSignedIn(page, coachSession('aal2', FACTORS), `/coach/clients/${LEO}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Leo Park' })).toBeVisible();
    await expect(page.locator('.client-head .avatar')).toHaveAttribute('data-initial', 'L');
  });
});
