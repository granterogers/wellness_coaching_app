import { expect, test, type Page } from '@playwright/test';
import { blockBackend, routeTodayReads, signIn } from './session';

// Grant's logo (DECISIONS 2026-12-23): the meditating figure in the atom's orbits, served once from
// public/brand/logo.svg and drawn as a mask in the logo token's colour, decorative wherever the
// name or the heading beside it names the page; and the home-screen icons made from it.

const LOGO_VIEWBOX = 'viewBox="57 57 1886 1853"';

async function logoStyle(page: Page, selector: string) {
  return page.locator(selector).evaluate((el) => {
    const s = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.color = 'var(--color-logo)';
    el.append(probe);
    const logo = getComputedStyle(probe).color;
    probe.remove();
    return {
      mask: s.getPropertyValue('mask-image') || s.getPropertyValue('-webkit-mask-image'),
      background: s.backgroundColor,
      logo,
      width: el.getBoundingClientRect().width,
      height: el.getBoundingClientRect().height,
    };
  });
}

test('the logo is served once, as an SVG the service worker keeps @core', async ({ request }) => {
  const res = await request.get('/brand/logo.svg');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('image/svg+xml');
  const svg = await res.text();
  expect(svg).toContain(LOGO_VIEWBOX);
  // Precached, so it shows offline and on a second start with no wait.
  expect(await (await request.get('/sw.js')).text()).toContain('brand/logo.svg');
  // The favicon is the logo too (not the old snake and orbit), in each scheme's accent.
  const favicon = await (await request.get('/favicon.svg')).text();
  expect(favicon).toContain(LOGO_VIEWBOX);
  expect(favicon).not.toContain('<ellipse');
});

test.describe('sign-in', () => {
  test.use({ serviceWorkers: 'block' });

  test('the logo is the hero’s centrepiece, large and decorative, over the full name @core', async ({
    page,
  }) => {
    await blockBackend(page);
    await page.goto('/join');
    const hero = page.locator('.hero .hero-mark');
    await expect(hero).toBeVisible();
    await expect(hero).toHaveAttribute('aria-hidden', 'true');
    const style = await logoStyle(page, '.hero .hero-mark');
    expect(style.mask).toContain('/brand/logo.svg');
    expect(style.background).toBe(style.logo);
    expect(style.width).toBeGreaterThanOrEqual(120);
    expect(style.width / style.height).toBeCloseTo(1886 / 1853, 2);
    // Nothing named "image" for assistive technology: the wordmark carries the name.
    await expect(page.locator('.hero, .brand').getByRole('img')).toHaveCount(0);
    await expect(page.locator('.brand')).toHaveText('Grant Rogers Wellness');
    await expect(page.getByText('Grant Rogers', { exact: true })).toBeVisible();
  });

  for (const size of [
    { width: 375, height: 667 },
    { width: 320, height: 568 },
  ]) {
    test(`on a short phone (${size.width}×${size.height}) the sign-in button is in view without a scroll`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await blockBackend(page);
      await page.goto('/join');
      const send = page.getByRole('button', { name: 'Send me a code' });
      // In iOS Safari the app first offers the Home Screen (where the same form then opens).
      const browser = page.getByRole('button', { name: 'Continue in the browser instead' });
      await expect(send.or(browser)).toBeVisible();
      if (await browser.isVisible()) await browser.click();
      await expect(send).toBeVisible();
      await expect(send).toBeInViewport({ ratio: 1 });
      // Where it sits on the page, scrolled to the top (a click on the Home Screen offer may have
      // scrolled to reach that button): wholly above the fold.
      const bottom = await send.evaluate((el) => el.getBoundingClientRect().bottom + window.scrollY);
      expect(bottom).toBeLessThanOrEqual(size.height);
      // The logo is still the hero's centrepiece.
      expect((await logoStyle(page, '.hero .hero-mark')).width).toBeGreaterThanOrEqual(80);
    });
  }

  test('the logo is preloaded by the page, in the CORS mode a mask fetches it in', async ({ page }) => {
    await blockBackend(page);
    await page.goto('/join');
    await expect(page.locator('.hero .hero-mark')).toBeVisible();
    const preload = page.locator('link[rel="preload"][href="/brand/logo.svg"]');
    await expect(preload).toHaveAttribute('as', 'image');
    // A CSS mask is fetched in CORS mode: a preload without crossorigin isn't, and both engines then
    // fetch the file a second time for the mask.
    expect(await preload.evaluate((el) => (el as HTMLLinkElement).crossOrigin)).toBe('anonymous');
    // The page's preload is what fetched it, before the styles asked.
    const first = await page.evaluate(
      () =>
        performance
          .getEntriesByType('resource')
          .find((e) => new URL(e.name).pathname === '/brand/logo.svg') as
          PerformanceResourceTiming | undefined,
    );
    expect(first?.initiatorType).toBe('link');
  });
});

test.describe('Today', () => {
  test.use({ serviceWorkers: 'block' });

  test('the logo sits beside the greeting, hidden from assistive technology', async ({ page }) => {
    await signIn(page);
    await blockBackend(page);
    await routeTodayReads(page);
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const logo = page.locator('.today-header .today-logo');
    await expect(logo).toBeVisible();
    await expect(logo).toHaveAttribute('aria-hidden', 'true');
    const style = await logoStyle(page, '.today-header .today-logo');
    expect(style.mask).toContain('/brand/logo.svg');
    expect(style.background).toBe(style.logo);
  });
});

test('the browser tab shows the logo on its own tile, sharp at 16 and 32 px', async ({ page }) => {
  await page.goto('/styleguide');
  const links = await page
    .locator('link[rel="icon"]')
    .evaluateAll((els) => els.map((el) => [el.getAttribute('href'), el.getAttribute('sizes')]));
  expect(links).toEqual(
    expect.arrayContaining([
      ['/favicon-16.png', '16x16'],
      ['/favicon-32.png', '32x32'],
    ]),
  );
  for (const [href, sizes] of links) {
    const tile = await page.evaluate(async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data;
      let alpha = 0;
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) {
        alpha += (data[i + 3] ?? 0) / 255;
        if ((data[i] ?? 255) + (data[i + 1] ?? 255) + (data[i + 2] ?? 255) < 450 && (data[i + 3] ?? 0) > 200)
          dark++;
      }
      const n = img.naturalWidth * img.naturalHeight;
      return { size: `${img.naturalWidth}x${img.naturalHeight}`, alpha: alpha / n, dark: dark / n };
    }, href ?? '');
    expect(tile.size, href ?? '').toBe(sizes);
    // An opaque light tile (it reads on a dark tab bar too), with the logo dark on it.
    expect(tile.alpha, href ?? '').toBeGreaterThan(0.9);
    expect(tile.dark, href ?? '').toBeGreaterThan(0.15);
  }
});

test('the home-screen icons are the logo on the page colour, at their sizes @core', async ({
  page,
  request,
}) => {
  const manifest = (await (await request.get('/manifest.webmanifest')).json()) as {
    icons: { src: string; sizes: string; purpose?: string }[];
  };
  const maskable = manifest.icons.find((i) => i.purpose?.split(' ').includes('maskable'));
  expect(maskable).toMatchObject({ src: '/icon-maskable-512.png', sizes: '512x512' });
  await page.goto('/styleguide');
  // Pixels: [corner, centre] of each icon, read through a canvas.
  const read = (src: string) =>
    page.evaluate(async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data;
      // How much of the icon is the logo's forest (#3F5F4A), exactly.
      let forest = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] === 63 && data[i + 1] === 95 && data[i + 2] === 74 && data[i + 3] === 255) forest++;
      }
      return {
        size: `${img.naturalWidth}x${img.naturalHeight}`,
        corner: [...data.slice(4 * (img.naturalWidth + 1), 4 * (img.naturalWidth + 1) + 4)],
        forest: forest / (img.naturalWidth * img.naturalHeight),
      };
    }, src);
  const page_ = [236, 237, 228, 255];
  // Full bleed where the platform shapes it: the maskable icon and the apple-touch icon.
  for (const [src, size] of [
    ['/icon-maskable-512.png', '512x512'],
    ['/apple-touch-icon.png', '180x180'],
  ] as const) {
    const px = await read(src);
    expect(px.size, src).toBe(size);
    expect(px.corner, src).toEqual(page_);
    expect(px.forest, src).toBeGreaterThan(0.1);
  }
  // Rounded tiles for the rest: the corner is clear.
  for (const [src, size] of [
    ['/icon-192.png', '192x192'],
    ['/icon-512.png', '512x512'],
  ] as const) {
    const px = await read(src);
    expect(px.size, src).toBe(size);
    expect(px.corner[3], src).toBe(0);
    expect(px.forest, src).toBeGreaterThan(0.1);
  }
});
