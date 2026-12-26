import { expect, test, type Page, type Route } from '@playwright/test';
import { BACKEND, blockBackend, routeTodayReads, signIn } from './session';

// Touch (DECISIONS 2026-12-23): every press answers at the finger's first contact, a tab slides in
// from its side without getting in the way of navigation or focus, sheets follow a drag down and
// go, and the haptics adapter is called on a tick, a tab change, a feeling and a dismissal.

test.use({ serviceWorkers: 'block' });

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const item = (id: string, type: string, title: string, order: number) => ({
  item_id: id,
  programme_id: 'p1',
  practice_id: `pr-${id}`,
  type,
  title_en: title,
  title_es: title,
  instructions_en: 'Slowly, with the breath.',
  instructions_es: 'Despacio, con la respiración.',
  duration_min: 10,
  media_url: null,
  time_of_day: 'morning',
  sort_order: order,
  cadence: 'daily',
  status: null,
  rest_day: false,
});

/** Three practices due today; ticks are kept, so a refetch after a sync shows them. */
async function routeClient(page: Page) {
  const done = new Map<string, string>();
  await blockBackend(page);
  await routeTodayReads(page);
  await page.route(`${BACKEND}/rest/v1/rpc/todays_items`, (route) =>
    json(
      [
        item('a', 'meditation', 'Morning sit', 1),
        item('b', 'breathwork', 'Box breathing', 2),
        item('c', 'stretching', 'Hamstring stretch', 3),
      ].map((i) => ({ ...i, status: done.get(i.item_id) ?? null })),
    )(route),
  );
  await page.route(`${BACKEND}/rest/v1/rpc/record_completion`, async (route) => {
    const body = route.request().postDataJSON() as { item: string; status: string };
    done.set(body.item, body.status);
    await json({})(route);
  });
  await page.route(`${BACKEND}/rest/v1/feedback*`, (route) => route.fulfill({ status: 201 }));
}

/** Records every vibration the app asks for, in browsers with and without the API. */
async function recordVibrations(page: Page) {
  await page.addInitScript(() => {
    const calls: unknown[] = [];
    (window as unknown as { __vibrations: unknown[] }).__vibrations = calls;
    Object.defineProperty(Navigator.prototype, 'vibrate', {
      configurable: true,
      value(pattern: unknown) {
        calls.push(pattern);
        return true;
      },
    });
  });
}
const vibrations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __vibrations: unknown[] }).__vibrations);

interface SwitchTick {
  focusSame: boolean;
  scrollSame: boolean;
  labelsLeft: number;
}

/**
 * Makes the page an iPhone on iOS 18 for the haptics adapter (switches, no vibration), and records
 * around each switch tick whether focus or the page moved, and whether anything was left behind.
 */
async function recordSwitchTicks(page: Page) {
  await page.addInitScript(() => {
    const ticks: unknown[] = [];
    (window as unknown as { __switchTicks: unknown[] }).__switchTicks = ticks;
    Object.defineProperty(Navigator.prototype, 'vibrate', { configurable: true, value: undefined });
    Object.defineProperty(HTMLInputElement.prototype, 'switch', { configurable: true, value: false });
    const proto = HTMLLabelElement.prototype;
    const click = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'click')?.value as (
      this: HTMLElement,
    ) => void;
    proto.click = function (this: HTMLLabelElement) {
      const focus = document.activeElement;
      const y = window.scrollY;
      click.call(this);
      queueMicrotask(() => {
        ticks.push({
          focusSame: document.activeElement === focus,
          scrollSame: window.scrollY === y,
          labelsLeft: document.querySelectorAll('body > label').length,
        });
      });
    };
  });
}
const switchTicks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __switchTicks: SwitchTick[] }).__switchTicks);

/**
 * Records each view transition the page starts, with the class the tab screen has once the page
 * has changed (the new screen's, which picks its animation).
 */
async function recordViewTransitions(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __transitions: string[] }).__transitions = seen;
    type Update = () => unknown;
    const proto = Document.prototype as unknown as {
      startViewTransition?: (arg?: Update | { update?: Update }) => unknown;
    };
    const original = proto.startViewTransition;
    if (!original) return;
    const classOf = () => {
      const screen = document.querySelector<HTMLElement>('.client-screen');
      return screen ? getComputedStyle(screen).getPropertyValue('view-transition-class') : '';
    };
    proto.startViewTransition = function (this: Document, arg) {
      const update = typeof arg === 'function' ? arg : arg?.update;
      const index = seen.push('') - 1;
      const wrapped = async () => {
        await update?.();
        seen[index] = classOf();
      };
      return original.call(
        this,
        typeof arg === 'function' || arg === undefined ? wrapped : { ...arg, update: wrapped },
      );
    };
  });
}

const card = (page: Page, name: string) =>
  page.locator('.practice', { hasText: name }).getByRole('button', { name: /^Done: / });
const scaleOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).scale);

test.describe('touch', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await routeClient(page);
  });

  test('a press sinks what the finger is on at once, and the release lets go', async ({ page }) => {
    await page.goto('/today');
    // By its class: once ticked, the feeling sheet hides the page from the accessibility tree. The
    // round tick is what logs a practice (option B, DECISIONS 2026-12-26).
    const sit = page.locator('.practice', { hasText: 'Morning sit' }).locator('.practice-tick');
    await expect(sit).toBeVisible();
    const box = await sit.boundingBox();
    if (!box) throw new Error('no card');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(sit).toHaveAttribute('data-pressed', '');
    // Sunk within the press (90 ms), by scale alone, and only once (:active and the mark agree).
    await expect.poll(() => scaleOf(page, '.practice-tick[data-pressed]')).toBe('0.97');
    await page.mouse.up();
    await expect(sit).not.toHaveAttribute('data-pressed');
    // Ticked (or, if the press outlasted a long press's 500 ms, ticked as partly done).
    await expect(sit).toHaveAttribute('aria-pressed', 'true');
    // Back to full size once the release's spring has settled.
    await expect.poll(() => sit.evaluate((el) => getComputedStyle(el).scale)).toMatch(/^(none|1)$/);
  });

  test('segments and tabs are pressable too', async ({ page }) => {
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Me' })).toBeVisible();
    for (const target of [
      page.locator('.segment').first(),
      page.getByRole('navigation').getByRole('link', { name: 'Week' }),
    ]) {
      await target.scrollIntoViewIfNeeded();
      await expect(target).toBeInViewport({ ratio: 1 });
      await page.waitForTimeout(250); // the scroll settles before the finger lands
      const b = await target.boundingBox();
      if (!b) throw new Error('not shown');
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await expect(target).toHaveAttribute('data-pressed', '');
      await page.mouse.up();
      await expect(target).not.toHaveAttribute('data-pressed');
    }
    await expect(page.getByRole('heading', { level: 1, name: /^Your week$/ })).toBeVisible();
    expect(await page.locator('[data-pressed]').count()).toBe(0);
  });

  test('the next practice to do is marked, and the mark moves on as it is done', async ({ page }) => {
    await page.goto('/today');
    await expect(page.locator('.practice', { hasText: 'Morning sit' })).toHaveAttribute('data-next', 'true');
    await expect(page.locator('.practice[data-next]')).toHaveCount(1);
    await card(page, 'Morning sit').click();
    await page.getByRole('dialog', { name: 'How do you feel?' }).press('Escape');
    await expect(page.locator('.practice', { hasText: 'Box breathing' })).toHaveAttribute(
      'data-next',
      'true',
    );
    await expect(page.locator('.practice[data-next]')).toHaveCount(1);
  });

  test('tabs slide in from their side without getting in the way of navigation or focus @core', async ({
    page,
  }) => {
    await recordViewTransitions(page);
    await page.goto('/today');
    const tabs = page.getByRole('navigation');
    const supported = await page.evaluate(() => 'startViewTransition' in document);
    const transitions = () =>
      page.evaluate(() => (window as unknown as { __transitions: string[] }).__transitions);
    await expect(card(page, 'Morning sit')).toBeVisible();

    const steps = [
      ['Week', /^Your week$/, 'tab-forward'],
      ['Me', /^Me$/, 'tab-forward'],
      ['Sessions', /^Sessions$/, 'tab-back'],
      ['Today', /^Good (morning|afternoon|evening), Ana$/, 'tab-back'],
    ] as const;
    for (const [i, [name, heading, cls]] of steps.entries()) {
      const link = tabs.getByRole('link', { name });
      await link.click();
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(link).toHaveAttribute('aria-current', 'page');
      // Focus stays on the tab that was chosen, as a native tab bar's does.
      await expect(link).toBeFocused();
      // The recorder names the transition just after its update resolves, so wait for it.
      if (supported) await expect.poll(async () => (await transitions())[i]).toBe(cls);
    }
    const count = (await transitions()).length;
    expect(count).toBe(supported ? steps.length : 0);

    // Only a tap on another tab slides: the current tab, or a tick, changes in place.
    await tabs.getByRole('link', { name: 'Today' }).click();
    await card(page, 'Morning sit').click();
    await page.getByRole('dialog', { name: 'How do you feel?' }).press('Escape');
    await expect(card(page, 'Morning sit')).toHaveAttribute('aria-pressed', 'true');
    expect((await transitions()).length).toBe(count);

    // The keyboard moves between tabs as before.
    await tabs.getByRole('link', { name: 'Week' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: /^Your week$/ })).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'Week' })).toBeFocused();
  });

  test('a sheet follows a drag down, springs back from a small one, and goes with a long one', async ({
    page,
  }) => {
    await recordVibrations(page);
    await page.goto('/today');
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    const sheet = page.getByRole('dialog', { name: 'Box breathing' });
    await expect(sheet).toContainText('Slowly, with the breath.');
    // Past the sheet's rise (a drag that starts while it rises is a scroll).
    await page.waitForTimeout(700);
    const handle = sheet.locator('.sheet-handle');
    const h = await handle.boundingBox();
    if (!h) throw new Error('no handle');
    const x = h.x + h.width / 2;
    const y = h.y + h.height / 2;
    const offset = () => sheet.evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42);

    // A small drag: the sheet follows the finger, then springs back.
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 30, { steps: 6 });
    await expect.poll(offset).toBeGreaterThan(10);
    // Held a moment before letting go, so it is a slow drag (a quick flick dismisses).
    await page.waitForTimeout(400);
    await page.mouse.up();
    await expect.poll(offset).toBeLessThan(1);
    await expect(sheet).toBeVisible();
    expect(await vibrations(page)).toEqual([]);

    // A long drag: the page shows through more as it goes, and on letting go it goes.
    const overlay = page.locator('.sheet-overlay');
    const dim = () => overlay.evaluate((el) => Number(getComputedStyle(el).opacity));
    const before = await dim();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 160, { steps: 10 });
    await expect.poll(offset).toBeGreaterThan(100);
    expect(await dim()).toBeLessThan(before);
    await page.mouse.move(x, y + 320, { steps: 6 });
    await page.mouse.up();
    await expect(sheet).toBeHidden();
    expect(await vibrations(page)).toEqual([8]);
    // Focus goes back to the page, and the sheet opens again as before.
    await page.locator('.practice-open', { hasText: 'Box breathing' }).click();
    await expect(sheet).toBeVisible();
    await sheet.press('Escape');
    await expect(sheet).toBeHidden();
  });

  test('on an iPhone the haptic (a hidden switch toggled) moves neither focus nor the page', async ({
    page,
  }) => {
    await recordSwitchTicks(page);
    await page.goto('/today');
    await card(page, 'Morning sit').click();
    await expect.poll(async () => (await switchTicks(page)).length).toBe(1);
    await page.getByRole('dialog', { name: 'How do you feel?' }).press('Escape');
    await page.getByRole('navigation').getByRole('link', { name: 'Me' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Me' })).toBeVisible();
    await expect.poll(async () => (await switchTicks(page)).length).toBe(2);
    const dark = page.locator('.segment', { hasText: 'Dark' });
    await dark.scrollIntoViewIfNeeded();
    await dark.click();
    await expect.poll(async () => (await switchTicks(page)).length).toBe(3);
    for (const tick of await switchTicks(page)) {
      expect(tick).toEqual({ focusSame: true, scrollSame: true, labelsLeft: 0 });
    }
    await expect(page.locator('body > label')).toHaveCount(0);
    await expect(page.locator('input[switch]')).toHaveCount(0);
  });

  test('the haptics adapter answers a tick, a feeling and a tab change', async ({ page }) => {
    await recordVibrations(page);
    await page.goto('/today');
    await card(page, 'Morning sit').click();
    await expect.poll(() => vibrations(page)).toEqual([10]);
    const feel = page.getByRole('dialog', { name: 'How do you feel?' });
    await feel.getByRole('button', { name: 'Steady' }).click();
    await expect(feel).toBeHidden();
    await expect.poll(() => vibrations(page)).toEqual([10, 6]);
    await page.getByRole('navigation').getByRole('link', { name: 'Week' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^Your week$/ })).toBeVisible();
    await expect.poll(() => vibrations(page)).toEqual([10, 6, 6]);
    // The tab already shown: nothing.
    await page.getByRole('navigation').getByRole('link', { name: 'Week' }).click();
    expect(await vibrations(page)).toEqual([10, 6, 6]);
  });
});
