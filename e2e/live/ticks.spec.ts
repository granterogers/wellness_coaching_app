import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { BACKEND } from '../session';
import {
  applyFixture,
  clearTicks,
  counts,
  settled,
  signInLive,
  tickRows,
  watchTicks,
  withKey,
} from './backend';

/**
 * The practices' ticks on Today: since the card opens the practice and a round tick logs it (option
 * B, DECISIONS 2026-12-26), the tick is what these tests tap. (backend.ts's `cards` names the card's
 * own buttons, which open the sheet.)
 */
const cards = (page: Page) => page.locator('.practice-tick');

// Brief §19.5 against the real back end (local Supabase): a double tap, two devices, offline ticks
// then reconnecting, and a flaky network each end with exactly one completion per practice. The
// database keeps one tick per practice and day whatever arrives, so each test also checks the
// devices: one write per tick, the stored tick is the device's write, and nothing they sent was
// refused. The tests share one client, so they run one at a time, each from an unticked day.

test.beforeAll(() => {
  applyFixture();
});

// The fixture client's day is Europe/London's, and the server decides which day a tick counts for.
// A test that runs across midnight would tick one day and read the next, so none starts in the
// last two minutes of the day: it waits until the new day has begun.
const MIDNIGHT_MARGIN_MS = 120_000;

/** Milliseconds until the next midnight in London. */
function untilLondonMidnight(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const elapsed = ((part('hour') * 60 + part('minute')) * 60 + part('second')) * 1000 + now.getMilliseconds();
  return 86_400_000 - elapsed;
}

test.beforeEach(async () => {
  const left = untilLondonMidnight(new Date());
  if (left < MIDNIGHT_MARGIN_MS) {
    const wait = left + 5_000;
    test.info().setTimeout(test.info().timeout + wait);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  await clearTicks();
});

async function openToday(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto('/today');
  await expect(cards(page)).toHaveCount(3);
  await expect(cards(page).first()).toHaveAttribute('aria-pressed', 'false');
  // The sheets load after the first paint; let them arrive before any test goes offline.
  await page.waitForLoadState('networkidle');
  return page;
}

const feelSheet = (page: Page) => page.getByRole('dialog', { name: 'How do you feel?' });

/** Taps a practice and closes the feeling sheet without a feeling (the tick stays). */
async function tick(page: Page, index: number): Promise<void> {
  await cards(page).nth(index).click();
  await expect(feelSheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(feelSheet(page)).toBeHidden();
  await expect(cards(page).nth(index)).toHaveAttribute('aria-pressed', 'true');
}

/** After a reload, every listed practice shows done. */
async function showsDone(page: Page, indexes: number[]): Promise<void> {
  await page.reload();
  for (const index of indexes) await expect(cards(page).nth(index)).toHaveAttribute('aria-pressed', 'true');
}

/** One write id per practice from this device, and each stored tick is that write. */
async function storedAsSent(watch: ReturnType<typeof watchTicks>): Promise<void> {
  const ids = watch.idsByItem();
  const rows = await tickRows();
  expect(Object.keys(ids).sort()).toEqual(rows.map((r) => r.programme_item_id).sort());
  for (const row of rows) expect(ids[row.programme_item_id]).toEqual([row.client_generated_id]);
  expect(watch.refused).toEqual([]);
}

test('a double tap ticks once', async ({ context }) => {
  await signInLive(context);
  const watch = watchTicks(context);
  const page = await openToday(context);
  // Two taps 80 ms apart, as a finger does, timed inside the page (the feeling sheet rises 150 ms
  // after the first). Both must reach the card, or the test proves nothing.
  const reached = await cards(page)
    .first()
    .evaluate(async (card) => {
      let clicks = 0;
      card.addEventListener('click', () => (clicks += 1), true);
      const tap = () => {
        for (const type of ['pointerdown', 'pointerup'])
          card.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true }));
        card.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      };
      tap();
      await new Promise((resolve) => setTimeout(resolve, 80));
      tap();
      return clicks;
    });
  expect(reached).toBe(2);
  await expect(feelSheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(cards(page).first()).toHaveAttribute('aria-pressed', 'true');
  await settled(page);
  await expect.poll(counts).toEqual([1]);
  await storedAsSent(watch);
  await showsDone(page, [0]);
});

test('two devices ticking the same practice make one tick', async ({ browser }) => {
  const phone = await browser.newContext();
  const tablet = await browser.newContext();
  await signInLive(phone);
  await signInLive(tablet);
  const phoneSent = watchTicks(phone);
  const tabletSent = watchTicks(tablet);
  const a = await openToday(phone);
  const b = await openToday(tablet); // loaded before the phone's tick: it still shows it undone
  await tick(a, 0);
  await settled(a);
  await expect.poll(counts).toEqual([1]);
  const first = await tickRows();
  await tick(b, 0);
  await settled(b);
  await expect.poll(() => tabletSent.sent.length).toBe(1);
  // The tablet's tick was accepted, and the stored tick is still the phone's: same write, same time.
  expect(await tickRows()).toEqual(first);
  await storedAsSent(phoneSent);
  expect(tabletSent.refused).toEqual([]);
  await showsDone(b, [0]);
  await phone.close();
  await tablet.close();
});

test('ticks made offline are sent once back online: one each', async ({ context }) => {
  await signInLive(context);
  const watch = watchTicks(context);
  const page = await openToday(context);
  await context.setOffline(true);
  for (const index of [0, 1, 2]) await tick(page, index);
  await expect(page.locator('.practice-queued')).toHaveCount(3);
  expect(await counts()).toEqual([]);
  await context.setOffline(false);
  await settled(page);
  await expect.poll(counts).toEqual([1, 1, 1]);
  await storedAsSent(watch);
  await showsDone(page, [0, 1, 2]);
});

test('two devices tick the same practice offline, then reconnect: one tick', async ({ browser }) => {
  const phone = await browser.newContext();
  const tablet = await browser.newContext();
  await signInLive(phone);
  await signInLive(tablet);
  const phoneSent = watchTicks(phone);
  const tabletSent = watchTicks(tablet);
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
  // Each device sent one write and both were accepted; the stored tick is one of them.
  const phoneIds = [...new Set(phoneSent.sent.map((s) => s.id))];
  const tabletIds = [...new Set(tabletSent.sent.map((s) => s.id))];
  expect(phoneIds).toHaveLength(1);
  expect(tabletIds).toHaveLength(1);
  const rows = await tickRows();
  expect([...phoneIds, ...tabletIds]).toContain(rows[0]?.client_generated_id);
  expect([...phoneSent.refused, ...tabletSent.refused]).toEqual([]);
  await showsDone(a, [1]);
  await showsDone(b, [1]);
  await phone.close();
  await tablet.close();
});

test('a flaky network (calls failing, the connection dropping) loses nothing and doubles nothing', async ({
  context,
}) => {
  await signInLive(context);
  const watch = watchTicks(context);
  const page = await openToday(context);
  // From here 30% of calls to the back end fail, on a fixed sequence: half never reach the server,
  // half reach it and commit but the answer is lost, so the device must send them again. The first
  // tick is always one of the second kind, so that case is never left to chance.
  let seed = 20261216;
  const draw = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 2 ** 32;
  };
  let flaky = true;
  let forced = false;
  let lostTicks = 0;
  await context.route(`${BACKEND}/**`, async (route) => {
    const isTick = route.request().url().includes('/rpc/record_completion');
    const first = isTick && !forced;
    if (first) forced = true;
    const roll = !flaky ? 1 : first ? 0.2 : draw();
    try {
      if (roll < 0.15) {
        await route.abort('connectionreset');
      } else if (roll < 0.3) {
        await route.fetch({ headers: withKey(route.request()) });
        if (isTick) lostTicks += 1;
        await route.abort('connectionreset');
      } else {
        await route.fallback();
      }
    } catch {
      // The page went offline or reloaded while the call was out: nothing left to answer.
    }
  });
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
  expect(lostTicks).toBeGreaterThan(0);
  await storedAsSent(watch);
  await showsDone(page, [0, 1, 2]);
});
