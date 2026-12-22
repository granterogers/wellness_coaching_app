import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { blockBackend, routeTodayReads, signIn } from './session';

const DIST = join(process.cwd(), 'dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/**
 * The built app on its own origin, so this test's service worker is nobody else's: the browser
 * fetches a worker update itself (Playwright can't route it), so the next release is served from
 * here, as the same worker with one line more once `release` is 2.
 */
function serveDist(state: { release: number }): Promise<Server> {
  const server = createServer((req, res) => {
    let path: string;
    try {
      path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
    } catch {
      path = '/';
    }
    let file = join(DIST, path);
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory())
      file = join(DIST, 'index.html');
    let body = readFileSync(file);
    if (path === '/sw.js' && state.release > 1)
      body = Buffer.concat([body, Buffer.from(`\n// release ${String(state.release)}\n`)]);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(body);
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      resolve(server);
    }),
  );
}

test.describe('app update @core', () => {
  // Tagged @chromium-only: Playwright's WebKit build cannot run service workers (docs/TESTING.md).
  test('a new version waits for Refresh, then takes over @chromium-only', async ({ page }) => {
    const state = { release: 1 };
    const server = await serveDist(state);
    try {
      const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
      await blockBackend(page);
      await routeTodayReads(page);
      await signIn(page);
      await page.goto(`${origin}/today`);
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await page.reload();
      expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

      state.release = 2;
      await page.evaluate(async () => {
        (window as unknown as { beforeUpdate: boolean }).beforeUpdate = true;
        await (await navigator.serviceWorker.getRegistration())?.update();
      });
      const refresh = page.getByRole('button', { name: /refresh|actualizar/i });
      await expect(refresh).toBeVisible();
      // Nothing changes until it's tapped: the new version waits, and is offered again after a reload.
      const waiting = () =>
        page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting));
      expect(await waiting()).toBe(true);
      await page.reload();
      await expect(refresh).toBeVisible();
      expect(await waiting()).toBe(true);
      await page.evaluate(() => {
        (window as unknown as { beforeUpdate: boolean }).beforeUpdate = true;
      });

      await refresh.click();
      // The page reloaded under the new version, with nothing left waiting.
      await page.waitForFunction(() => !(window as unknown as { beforeUpdate?: boolean }).beforeUpdate);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const after = await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        return { controlled: navigator.serviceWorker.controller !== null, waiting: reg?.waiting ?? null };
      });
      expect(after).toEqual({ controlled: true, waiting: null });
      await expect(refresh).toBeHidden();
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
