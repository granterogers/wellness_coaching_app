import { expect, test, type APIRequestContext } from '@playwright/test';
import { BACKEND, routeTodayReads, signIn } from './session';

// What the shell delivers: icons at their declared sizes, preloaded fonts that exist, every font
// loading, and no request leaving our own origin or our own back end (CLAUDE.md: no third-party
// requests).

function pngSize(body: Buffer): string {
  // PNG signature, then the IHDR chunk: width and height are big-endian at bytes 16 and 20.
  expect(body.subarray(1, 4).toString('latin1')).toBe('PNG');
  return `${body.readUInt32BE(16)}x${body.readUInt32BE(20)}`;
}

async function png(request: APIRequestContext, path: string): Promise<string> {
  const res = await request.get(path);
  expect(res.status(), path).toBe(200);
  expect(res.headers()['content-type'], path).toContain('image/png');
  return pngSize(await res.body());
}

test('manifest icons and the apple-touch icon exist at their declared sizes @core', async ({
  page,
  request,
}) => {
  await signIn(page);
  await page.goto('/today');
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = (await (await request.get(manifestHref ?? '/manifest.webmanifest')).json()) as {
    icons: { src: string; sizes: string; type: string; purpose?: string }[];
  };
  expect(manifest.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(manifest.icons.some((i) => i.purpose?.split(' ').includes('maskable'))).toBe(true);
  for (const icon of manifest.icons) {
    if (icon.type === 'image/svg+xml') {
      const res = await request.get(icon.src);
      expect(res.status(), icon.src).toBe(200);
      expect(res.headers()['content-type'], icon.src).toContain('image/svg+xml');
      expect(icon.sizes).toBe('any');
    } else {
      expect(icon.type).toBe('image/png');
      expect(await png(request, icon.src)).toBe(icon.sizes);
    }
  }
  const touch = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  expect(await png(request, touch ?? '')).toBe('180x180');
});

test('every preloaded font exists and every font face loads @core', async ({ page, request }) => {
  await page.goto('/styleguide');
  const preloads = await page
    .locator('link[rel="preload"][as="font"]')
    .evaluateAll((links) => links.map((l) => (l as HTMLLinkElement).href));
  expect(preloads.length).toBeGreaterThan(0);
  for (const href of preloads) {
    const res = await request.get(href);
    expect(res.status(), href).toBe(200);
    expect(res.headers()['content-type'], href).toContain('font/woff2');
  }
  const faces = await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.fonts].map((f) => f.load().catch(() => undefined)));
    return [...document.fonts].map((f) => `${f.family} ${f.weight}: ${f.status}`);
  });
  expect(faces.length).toBeGreaterThanOrEqual(4);
  expect(faces.filter((f) => !f.endsWith(': loaded'))).toEqual([]);
});

for (const path of ['/today', '/styleguide']) {
  test(`${path} makes no request outside our own origin @core`, async ({ page, baseURL }) => {
    const origin = new URL(baseURL ?? 'http://localhost:4173').origin;
    // Today reads its data from our own back end (Supabase); nothing else may leave the origin.
    const allowed = path === '/today' ? [origin, new URL(BACKEND).origin] : [origin];
    const foreign: string[] = [];
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (!['data:', 'blob:'].includes(url.protocol) && !allowed.includes(url.origin))
        foreign.push(req.url());
    });
    await signIn(page);
    if (path === '/today') await routeTodayReads(page);
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    expect(foreign).toEqual([]);
  });
}
