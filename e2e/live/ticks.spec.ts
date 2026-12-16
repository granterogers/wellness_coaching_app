import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { BACKEND } from '../session';
import { cards, clearTicks, settled, signInLive, ticks } from './backend';

// Brief §19.5 against the real back end (local Supabase): a double tap, two devices, offline ticks
// then reconnecting, and a flaky network each end with exactly one completion per practice. The
// tests share one seeded client, so they run one at a time (`--workers=1`), each from an unticked day.

test.describe.configure({ mode: 'serial' });

test.beforeEach(async () => {
  await clearTicks();
});

async function openToday(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto('/today');
  await expect(cards(page)).toHaveCount(3);
  await expect(cards(page).first()).toHaveAttribute('aria-pressed', 'false');
  return page;
}

/** Taps a practice and closes the feeling sheet without a feeling (the tick stays). */
async function tick(page: Page, index: number): Promise<void> {
  await cards(page).nth(index).click();
  const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(cards(page).nth(index)).toHaveAttribute('aria-pressed', 'true');
}

const counts = async () => Object.values(await ticks()).sort();

test('a double tap ticks once', async ({ context }) => {
  await signInLive(context);
  const page = await openToday(context);
  await cards(page).first().dblclick();
  const sheet = page.getByRole('dialog', { name: 'How do you feel?' });
  if (await sheet.isVisible()) await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await settled(page);
  const pressed = await cards(page).evaluateAll((all) => all.filter((c) => c.ariaPressed === 'true').length);
  await expect.poll(counts).toEqual(Array(pressed).fill(1));
  expect(pressed).toBe(1);
});

test('two devices ticking the same practice make one tick', async ({ browser }) => {
  const phone = await browser.newContext();
  const tablet = await browser.newContext();
  await signInLive(phone);
  await signInLive(tablet);
  const a = await openToday(phone);
  const b = await openToday(tablet); // loaded before the phone's tick: it still shows it undone
  await tick(a, 0);
  await settled(a);
  await tick(b, 0);
  await settled(b);
  await expect.poll(counts).toEqual([1]);
  await b.reload();
  await expect(cards(b).first()).toHaveAttribute('aria-pressed', 'true');
  await phone.close();
  await tablet.close();
});

test('ticks made offline are sent once back online: one each', async ({ context }) => {
  await signInLive(context);
  const page = await openToday(context);
  await context.setOffline(true);
  for (const index of [0, 1, 2]) await tick(page, index);
  await expect(page.locator('.practice-queued')).toHaveCount(3);
  expect(await counts()).toEqual([]);
  await context.setOffline(false);
  await settled(page);
  await expect.poll(counts).toEqual([1, 1, 1]);
});

test('two devices tick the same practice offline, then reconnect: one tick', async ({ browser }) => {
  const phone = await browser.newContext();
  const tablet = await browser.newContext();
  await signInLive(phone);
  await signInLive(tablet);
  const a = await openToday(phone);
  const b = await openToday(tablet);
  await phone.setOffline(true);
  await tablet.setOffline(true);
  await tick(a, 1);
  await tick(b, 1);
  await Promise.all([phone.setOffline(false), tablet.setOffline(false)]);
  await settled(a);
  await settled(b);
  await expect.poll(counts).toEqual([1]);
  await phone.close();
  await tablet.close();
});

test('a flaky network (calls failing, the connection dropping) loses nothing and doubles nothing', async ({
  context,
}) => {
  await signInLive(context);
  // A fixed sequence, so a failure replays: 30% of calls to the back end fail.
  let seed = 20261216;
  const unlucky = () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31 < 0.3;
  };
  let flaky = true;
  await context.route(`${BACKEND}/**`, (route) =>
    flaky && unlucky() ? route.abort('connectionreset') : route.fallback(),
  );
  const page = await context.newPage();
  await page.goto('/today');
  await expect(cards(page)).toHaveCount(3, { timeout: 30_000 });
  await tick(page, 0);
  await context.setOffline(true);
  await tick(page, 1);
  await context.setOffline(false);
  await tick(page, 2);
  await context.setOffline(true);
  await page.reload().catch(() => undefined); // offline: the reload itself may fail
  await context.setOffline(false);
  await page.goto('/today');
  await expect(cards(page)).toHaveCount(3, { timeout: 30_000 });
  // The network recovers; going offline and back starts a replay of whatever still waits.
  flaky = false;
  await context.setOffline(true);
  await context.setOffline(false);
  await settled(page);
  await expect.poll(counts).toEqual([1, 1, 1]);
  await page.reload();
  for (const index of [0, 1, 2]) await expect(cards(page).nth(index)).toHaveAttribute('aria-pressed', 'true');
});
