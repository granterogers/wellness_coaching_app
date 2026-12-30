import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { blockBackend } from './session';

// /guide (DECISIONS 2026-12-30): how the app works, as a film from the app's own site, linked from
// the invite email before anyone has signed in, and from Me.

const FILM = /\/films\/client-guide-en\.mp4$/;

/** The film's state once the browser has read its header (or failed to). */
async function filmState(page: Page) {
  const video = page.locator('video.film-video');
  await expect(video).toBeVisible();
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState > 0 || el.error !== null), {
      timeout: 15_000,
    })
    .toBe(true);
  return video.evaluate((el: HTMLVideoElement) => ({
    src: el.currentSrc,
    poster: el.poster,
    error: el.error?.code ?? null,
    duration: el.duration,
    width: el.videoWidth,
    height: el.videoHeight,
  }));
}

test.describe('the guide film', () => {
  test.use({ serviceWorkers: 'block' });

  test('@core opens signed out, and the film plays', async ({ page }) => {
    const attempted = await blockBackend(page);
    await page.goto('/guide');
    await expect(page.getByRole('heading', { level: 1, name: 'How the app works' })).toBeVisible();
    // Nobody is sent to sign in first.
    await expect(page).toHaveURL(/\/guide$/);
    await expect(page.getByText('Narrated by an AI voice.')).toBeVisible();

    const film = await filmState(page);
    expect(film.error).toBeNull();
    expect(film.src).toMatch(FILM);
    expect(film.poster).toMatch(/\/films\/client-guide-en\.jpg$/);
    // Portrait, a little under three minutes.
    expect(film.height).toBeGreaterThan(film.width);
    expect(film.duration).toBeGreaterThan(150);
    expect(film.duration).toBeLessThan(180);

    // It plays (muted here, as a test can't tap play with sound).
    const played = await page.locator('video.film-video').evaluate(async (el: HTMLVideoElement) => {
      el.muted = true;
      await el.play();
      await new Promise<void>((resolve) => {
        const check = () => {
          if (el.currentTime > 0.2) resolve();
          else requestAnimationFrame(check);
        };
        check();
      });
      el.pause();
      return el.currentTime;
    });
    expect(played).toBeGreaterThan(0.2);
    // The page asks the back end for nothing.
    expect(attempted).toEqual([]);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`meets WCAG 2.2 AA (${scheme})`, async ({ page }) => {
      await blockBackend(page);
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/guide');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await filmState(page);
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
      ).toEqual([]);
    });
  }

  test('Open the app goes to sign-in for someone signed out', async ({ page }) => {
    await blockBackend(page);
    await page.goto('/guide');
    await page.getByRole('link', { name: 'Open the app' }).click();
    await expect(page).toHaveURL(/\/join/);
  });

  test('in Spanish, says plainly that the film and its subtitles are in English', async ({ page }) => {
    await blockBackend(page);
    await page.goto('/guide?lang=es');
    await expect(page.getByRole('heading', { level: 1, name: 'Cómo funciona la app' })).toBeVisible();
    await expect(page.getByText('El vídeo y sus subtítulos están en inglés.')).toBeVisible();
    await expect(page.getByText('Narrado por una voz de IA.')).toBeVisible();
    expect((await filmState(page)).src).toMatch(FILM);
  });

  test('a film that can’t load says so calmly, in its place, and Try again brings it back', async ({
    page,
  }) => {
    await blockBackend(page);
    // The first request fails; every one after it goes through.
    let refused = false;
    await page.route('**/films/*.mp4', async (route) => {
      if (refused) return route.continue();
      refused = true;
      await route.abort('internetdisconnected');
    });
    await page.goto('/guide');
    await expect(page.getByRole('status')).toHaveText(
      'The video didn’t load. Check your connection and try again.',
    );
    // The panel stands in the film's place: no dead player beside it.
    await expect(page.locator('video.film-video')).toBeHidden();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('video.film-video')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    const film = await filmState(page);
    expect(film.error).toBeNull();
    expect(film.duration).toBeGreaterThan(150);
  });

  test('the whole film fits on a phone screen, under the words', async ({ page }) => {
    await blockBackend(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/guide');
    const box = await page.locator('video.film-video').boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.height).toBeLessThanOrEqual(844);
    // Nothing scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

test.describe('the guide film on one screen', () => {
  test.use({ serviceWorkers: 'block' });

  for (const [width, height] of [
    [390, 844],
    [375, 667],
  ] as const) {
    for (const lang of ['en', 'es'] as const) {
      test(`@core at ${String(width)} x ${String(height)} in ${lang}, the film, its controls and the AI-voice note are all in view`, async ({
        page,
      }) => {
        await blockBackend(page);
        await page.setViewportSize({ width, height });
        await page.goto(`/guide?lang=${lang}`);
        const voice = page.getByText(
          lang === 'es' ? 'Narrado por una voz de IA.' : 'Narrated by an AI voice.',
        );
        await expect(voice).toBeVisible();
        await filmState(page);
        // The entrance has settled (the words rise into place).
        await page.waitForTimeout(800);
        const video = await page.locator('video.film-video').boundingBox();
        const note = await voice.boundingBox();
        expect(video).not.toBeNull();
        expect(note).not.toBeNull();
        if (!video || !note) return;
        expect(video.y + video.height).toBeLessThanOrEqual(height);
        expect(note.y + note.height).toBeLessThanOrEqual(height);
        // Read before the film: the note sits above it.
        expect(note.y + note.height).toBeLessThanOrEqual(video.y);
        // Within the gutters, and still a film worth watching.
        expect(video.x).toBeGreaterThanOrEqual(20);
        expect(video.x + video.width).toBeLessThanOrEqual(width - 20);
        expect(video.height).toBeGreaterThanOrEqual(150);
        // The way on is in view too, and nothing scrolls.
        const way = await page
          .getByRole('link', { name: lang === 'es' ? 'Abrir la app' : 'Open the app' })
          .boundingBox();
        expect(way && way.y + way.height).toBeLessThanOrEqual(height);
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height);
      });
    }
  }
});

test.describe('with the service worker', () => {
  test('@core @chromium-only the film opened in a tab of its own is the file, never the app', async ({
    page,
  }) => {
    await blockBackend(page);
    await page.goto('/guide');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    // A navigation to the file itself: the worker leaves /films/ to the network.
    const response = await page.goto('/films/client-guide-en.mp4');
    expect(response?.headers()['content-type']).toMatch(/^video\/mp4/);
    expect(response?.fromServiceWorker()).toBe(false);
  });
});
