// Rasterises public/brand/logo.svg into the app icons and the favicon tiles (forest logo on a sage
// tile), as the website's scripts/favicons.mjs does with sharp. Run from the repo root.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const ink = '#3F5F4A',
  bg = '#ECEDE4';
const logo = readFileSync('public/brand/logo.svg', 'utf8').replaceAll('currentColor', ink);
const src = 'data:image/svg+xml;base64,' + Buffer.from(logo).toString('base64');
const icons = [
  ['public/icon-192.png', 192, 0.1, 0.2],
  ['public/icon-512.png', 512, 0.1, 0.2],
  ['public/icon-maskable-512.png', 512, 0.2, 0], // inside the maskable safe zone (the middle 80% circle)
  ['public/apple-touch-icon.png', 180, 0.12, 0], // iOS rounds the corners itself
  // A browser tab's: the logo nearly to the edge, so it still reads at 16 px, in light and dark.
  ['public/favicon-16.png', 16, 0.03, 0.2],
  ['public/favicon-32.png', 32, 0.04, 0.2],
  ['public/favicon-48.png', 48, 0.05, 0.2],
];
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [file, size, pad, radius] of icons) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">
    <div id="t" style="width:${size}px;height:${size}px;border-radius:${size * radius}px;background:${bg};display:grid;place-items:center">
    <img src="${src}" style="width:${size * (1 - 2 * pad)}px;height:${size * (1 - 2 * pad)}px;object-fit:contain"></div></body></html>`);
  await page.locator('img').evaluate((img) => img.decode());
  await page.locator('#t').screenshot({ path: file, omitBackground: true });
  console.log(file);
}
await browser.close();
