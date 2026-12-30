import { expect, test as setup } from '@playwright/test';
import { blockBackend, routeTodayReads, signIn } from './session';

// Runs once before the WebKit tests on each machine (and in each shard), in a browser of its own,
// and checks nothing about the app. On Linux, Playwright's WebKit draws in software through Mesa,
// which compiles the shaders a view transition needs the first time any browser on the machine
// draws one and keeps them in its disk cache. On a fresh CI runner that first tab tap held the page
// for 2–4 s and showed the next tab up to 7.7 s later, so whichever test happened to tap a tab first
// paid for it (points.spec.ts "leaving Today before a card shows…", DECISIONS 2026-12-30). After
// this tap, a first tap in a new browser took 0.8–1.6 s there. Assertions here only make sure the
// tap happened; the tests' own waits are unchanged.
setup.use({ serviceWorkers: 'block' });

setup('warm WebKit’s shader cache with one tab change', async ({ page }) => {
  setup.setTimeout(60_000); // sign-in, a first load and a cold tab change, each allowed 30 s below
  await signIn(page);
  await blockBackend(page);
  await routeTodayReads(page);
  await page.goto('/today');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Week' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your week' })).toBeVisible({ timeout: 30_000 });
});
