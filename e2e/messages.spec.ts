import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BACKEND, TEST_USER_ID, blockBackend, signIn } from './session';

// The client's messages with their coach (DECISIONS 2026-12-30), reached from the top of Sessions:
// a dot on the Sessions tab only while the coach's words wait unread, the thread read once shown, a
// message saved on the device first and sent once (offline too), and a refused one given back.
// Every call is routed; anything else is refused.

test.use({ serviceWorkers: 'block', timezoneId: 'Europe/London' });

const COACH = '00000000-0000-4000-8000-0000000000c1';

interface Row {
  id: string;
  coach_id: string;
  sender: 'coach' | 'client';
  body: string;
  created_at: string;
  read_at: string | null;
  client_generated_id: string;
  reply_to_voice_note: number | null;
  reply_to_reflection: number | null;
}

const row = (
  n: number,
  sender: Row['sender'],
  body: string,
  createdAt: string,
  over: Partial<Row> = {},
): Row => ({
  id: `00000000-0000-4000-8000-00000000000${String(n)}`,
  coach_id: COACH,
  sender,
  body,
  created_at: createdAt,
  read_at: null,
  client_generated_id: `00000000-0000-4000-9000-00000000000${String(n)}`,
  reply_to_voice_note: null,
  reply_to_reflection: null,
  ...over,
});

/** Two days of a thread: the client's question (read by the coach), the coach's two answers, unread. */
const thread = (): Row[] => [
  row(
    1,
    'client',
    'Is it fine to do the breathing at night?',
    new Date(Date.now() - 26 * 3600_000).toISOString(),
    {
      read_at: new Date(Date.now() - 25 * 3600_000).toISOString(),
    },
  ),
  row(2, 'coach', 'Yes, it’s lovely before bed.', new Date(Date.now() - 2 * 3600_000).toISOString(), {
    reply_to_reflection: 5,
  }),
  row(3, 'coach', 'Keep the lights low.', new Date(Date.now() - 3600_000).toISOString()),
];

interface Options {
  rows?: Row[];
  /** Whether coaching is open (else the link has ended). */
  status?: string;
  /** The answers to sending, one per send (then 201). */
  sends?: (201 | 403)[];
  locale?: 'en' | 'es';
  /** Other links of the client's, with how many of that coach's messages wait unread. */
  others?: { status: string; unread: number }[];
}

async function open(page: Page, path: string, options: Options = {}) {
  const attempted = await blockBackend(page);
  const answer = (body: unknown) => (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const state = {
    rows: options.rows ?? thread(),
    status: options.status ?? 'active',
    offline: false,
    posts: [] as Record<string, unknown>[],
    reads: [] as { other: string; up_to: string }[],
    linkReads: [] as string[],
    sends: [...(options.sends ?? [])],
  };
  const unread = () => state.rows.filter((r) => r.sender === 'coach' && r.read_at === null).length;
  await page.route(
    `${BACKEND}/rest/v1/profiles*`,
    answer({ full_name: 'Ana López', timezone: 'Europe/London', locale: options.locale ?? 'en' }),
  );
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    answer({ reminders_enabled: true, theme: 'system' }),
  );
  await page.route(`${BACKEND}/rest/v1/current_consents*`, answer([]));
  await page.route(`${BACKEND}/rest/v1/sessions*`, answer([]));
  await page.route(`${BACKEND}/rest/v1/rpc/my_booking_link`, answer(null));
  // The links: the shell's read counts the coach's unread messages in the same request.
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, async (route) => {
    if (state.offline) return route.abort('internetdisconnected');
    state.linkReads.push(decodeURIComponent(new URL(route.request().url()).search));
    return answer([
      { status: state.status, coach_id: COACH, unread: [{ count: unread() }] },
      ...(options.others ?? []).map((o, i) => ({
        status: o.status,
        coach_id: `00000000-0000-4000-8000-0000000000d${String(i)}`,
        unread: [{ count: o.unread }],
      })),
    ])(route);
  });
  await page.route(`${BACKEND}/rest/v1/messages*`, async (route) => {
    if (state.offline) return route.abort('internetdisconnected');
    const req = route.request();
    if (req.method() === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown> & {
        client_generated_id: string;
        body: string;
      };
      state.posts.push(body);
      if (state.sends.shift() === 403)
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ code: '42501', message: "this conversation isn't open" }),
        });
      if (state.rows.some((r) => r.client_generated_id === body.client_generated_id))
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ code: '23505', message: 'duplicate key value' }),
        });
      state.rows.push(
        row(state.rows.length + 1, 'client', body.body, new Date().toISOString(), {
          client_generated_id: body.client_generated_id,
        }),
      );
      return route.fulfill({ status: 201, body: '' });
    }
    return answer([...state.rows].sort((a, b) => b.created_at.localeCompare(a.created_at)))(route);
  });
  await page.route(`${BACKEND}/rest/v1/rpc/mark_messages_read`, async (route) => {
    if (state.offline) return route.abort('internetdisconnected');
    const body = route.request().postDataJSON() as { other: string; up_to: string };
    state.reads.push(body);
    for (const r of state.rows)
      if (r.sender === 'coach' && r.read_at === null && r.created_at <= body.up_to)
        r.read_at = new Date().toISOString();
    return answer(1)(route);
  });
  if (options.locale === 'es')
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
  await signIn(page);
  await page.goto(path);
  return { attempted, state };
}

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Main' });

test.describe('client messages @core', () => {
  test('a dot on Sessions while the coach’s words wait; read once shown, then the dot goes', async ({
    page,
  }) => {
    const { attempted, state } = await open(page, '/sessions');
    // The links read counts only the coach's unread messages, in one request.
    await expect.poll(() => state.linkReads.length).toBeGreaterThan(0);
    expect(state.linkReads[0]).toContain('select=status,unread:messages(count)');
    expect(state.linkReads[0]).toContain('unread.sender=eq.coach');
    expect(state.linkReads[0]).toContain('unread.read_at=is.null');

    const sessionsTab = tabs(page).getByRole('link', { name: 'Sessions New messages' });
    await expect(sessionsTab).toBeVisible();
    // On the current tab the dot keeps quiet (the screen says it); the name still does.
    await expect(sessionsTab.locator('.tab-dot')).toBeHidden();
    const link = page.getByRole('link', { name: /^Messages/ });
    await expect(link).toContainText('2 new messages');
    await link.click();

    await expect(page).toHaveURL(/\/sessions\/messages$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Messages' })).toBeVisible();
    const items = page.getByRole('log', { name: 'Your messages with your coach' }).getByRole('listitem');
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toContainText('You: Is it fine to do the breathing at night?');
    await expect(items.nth(1)).toContainText('Your coach: About your weekly reflection');
    await expect(items.nth(1)).toContainText('Yes, it’s lovely before bed.');
    await expect(items.nth(2)).toContainText('Keep the lights low.');
    // The client's own message the coach has read says so.
    await expect(items.nth(0)).toContainText('Seen');
    // Read up to the latest of the coach's shown; the dot goes at once.
    await expect.poll(() => state.reads).toEqual([{ other: COACH, up_to: state.rows[2]?.created_at }]);
    await expect(tabs(page).locator('.tab-dot')).toHaveCount(0);
    await expect(tabs(page).getByRole('link', { name: 'Sessions', exact: true })).toBeVisible();

    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
    expect(attempted).toEqual([]);
  });

  test('nothing unread: no dot, and Sessions offers to write', async ({ page }) => {
    const rows = thread().map((r) => ({ ...r, read_at: r.read_at ?? new Date().toISOString() }));
    const { attempted } = await open(page, '/sessions', { rows });
    await expect(page.getByRole('link', { name: /^Messages/ })).toContainText('Write to your coach');
    await expect(tabs(page).getByRole('link', { name: 'Sessions', exact: true })).toBeVisible();
    await expect(tabs(page).locator('.tab-dot')).toHaveCount(0);
    expect(attempted).toEqual([]);
  });

  test('a message is sent once, trimmed, in the client’s own name', async ({ page }) => {
    const { state } = await open(page, '/sessions/messages');
    const box = page.getByRole('textbox', { name: 'Message to your coach' });
    await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
    await box.fill('   ');
    await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
    await box.fill('  Thank you, I’ll try it tonight.  ');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(box).toHaveValue('');
    await expect(box).toBeFocused();
    // Said politely, for a screen reader.
    await expect(page.locator('.messages-compose [role="status"]')).toHaveText('Sent');
    const items = page.getByRole('log', { name: 'Your messages with your coach' }).getByRole('listitem');
    await expect(items).toHaveCount(4);
    await expect(items.nth(3)).toContainText('Thank you, I’ll try it tonight.');
    await expect(items.nth(3)).not.toContainText('Saved on this device');
    // The message shows at once; its send follows.
    await expect.poll(() => state.posts.length).toBe(1);
    expect(state.posts).toEqual([
      {
        coach_id: COACH,
        client_id: TEST_USER_ID,
        sender: 'client',
        client_generated_id: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
        body: 'Thank you, I’ll try it tonight.',
      },
    ]);
  });

  test('offline, a message waits on the device and goes once the connection is back', async ({
    page,
    context,
  }) => {
    const { state } = await open(page, '/sessions/messages');
    const items = page.getByRole('log', { name: 'Your messages with your coach' }).getByRole('listitem');
    await expect(items).toHaveCount(3);
    state.offline = true;
    await context.setOffline(true);
    await page.getByRole('textbox', { name: 'Message to your coach' }).fill('Sent from the train.');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(items).toHaveCount(4);
    await expect(items.nth(3)).toContainText('Sent from the train.');
    await expect(items.nth(3)).toContainText('Saved on this device. It’ll send when you’re online.');
    await expect(page.locator('.messages-compose [role="status"]')).toHaveText('Saved on this device');
    expect(state.rows.filter((r) => r.body === 'Sent from the train.')).toHaveLength(0);

    state.offline = false;
    await context.setOffline(false);
    await expect(items.nth(3)).not.toContainText('Saved on this device');
    await expect(items).toHaveCount(4);
    await expect.poll(() => state.rows.filter((r) => r.body === 'Sent from the train.').length).toBe(1);
    expect(state.posts.filter((p) => p.body === 'Sent from the train.')).toHaveLength(1);
  });

  test('a message the server refuses comes back into the box, said once', async ({ page }) => {
    const { state } = await open(page, '/sessions/messages', { sends: [403] });
    const box = page.getByRole('textbox', { name: 'Message to your coach' });
    await box.fill('Are we still on for Thursday?');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'Coaching isn’t open, so this wasn’t sent. It’s back in the box.',
    );
    await expect(box).toHaveValue('Are we still on for Thursday?');
    await expect(page.getByText('Saved on this device')).toHaveCount(0);
    expect(state.posts).toHaveLength(1);
  });

  test('several refused, with something new in the box: each goes back after it, a blank line apart', async ({
    page,
    context,
  }) => {
    const { state } = await open(page, '/sessions/messages', { sends: [403, 403] });
    const box = page.getByRole('textbox', { name: 'Message to your coach' });
    const items = page.getByRole('log', { name: 'Your messages with your coach' }).getByRole('listitem');
    await expect(items).toHaveCount(3);
    state.offline = true;
    await context.setOffline(true);
    await box.fill('First of two.');
    await page.getByRole('button', { name: 'Send' }).click();
    await box.fill('Second of two.');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(items).toHaveCount(5);
    await box.fill('Still writing');
    state.offline = false;
    await context.setOffline(false);
    await expect(box).toHaveValue('Still writing\n\nFirst of two.\n\nSecond of two.');
    await expect(page.getByRole('alert')).toContainText('back in the box');
    await expect(items).toHaveCount(3);
    expect(state.posts).toHaveLength(2);
  });

  test('an ended thread’s unread messages never show a dot (it is read-only)', async ({ page }) => {
    const rows = thread().map((r) => ({ ...r, read_at: r.read_at ?? new Date().toISOString() }));
    const { attempted } = await open(page, '/sessions', { rows, others: [{ status: 'ended', unread: 3 }] });
    await expect(page.getByRole('link', { name: /^Messages/ })).toContainText('Write to your coach');
    await expect(tabs(page).getByRole('link', { name: 'Sessions', exact: true })).toBeVisible();
    await expect(tabs(page).locator('.tab-dot')).toHaveCount(0);
    expect(attempted).toEqual([]);
  });

  for (const size of [
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ]) {
    test(`at ${String(size.width)}×${String(size.height)}, the box and Send open above the tab bar, and stay there after a send`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const long = Array.from({ length: 12 }, (_, i) =>
        row(
          10 + i,
          i % 2 ? 'coach' : 'client',
          `Message ${String(i + 1)}, long enough to wrap onto a second line on a phone.`,
          new Date(Date.now() - (13 - i) * 3600_000).toISOString(),
          { read_at: new Date().toISOString() },
        ),
      );
      await open(page, '/sessions/messages', { rows: long });
      const send = page.getByRole('button', { name: 'Send' });
      const box = page.getByRole('textbox', { name: 'Message to your coach' });
      const clear = async () => {
        await expect(box).toBeInViewport();
        await expect(send).toBeInViewport({ ratio: 1 });
        await expect
          .poll(async () => {
            const bar = await tabs(page).boundingBox();
            const button = await send.boundingBox();
            return bar !== null && button !== null && button.y + button.height <= bar.y;
          })
          .toBe(true);
        // A tap on Send lands on Send, not on the tab bar.
        const hit = await send.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
        expect(hit).toBe(true);
      };
      await expect(
        page.getByRole('log', { name: 'Your messages with your coach' }).getByRole('listitem'),
      ).toHaveCount(12);
      await clear();
      await box.fill('One more.');
      await send.click();
      await expect(
        page.getByRole('log', { name: 'Your messages with your coach' }).getByRole('listitem'),
      ).toHaveCount(13);
      await clear();
    });
  }

  test('a message on its way says so, never “saved on this device” while online', async ({ page }) => {
    const { state } = await open(page, '/sessions/messages');
    // The send is held, so the message stays on its way.
    const gate = Promise.withResolvers<undefined>();
    const held = gate.promise;
    const release = () => {
      gate.resolve(undefined);
    };
    await page.route(`${BACKEND}/rest/v1/messages*`, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      await held;
      return route.fallback();
    });
    await page.getByRole('textbox', { name: 'Message to your coach' }).fill('On its way.');
    await page.getByRole('button', { name: 'Send' }).click();
    const items = page.getByRole('log', { name: 'Your messages with your coach' }).getByRole('listitem');
    await expect(items.nth(3)).toContainText('Sending…');
    await expect(items.nth(3)).not.toContainText('Saved on this device');
    release();
    await expect(items.nth(3)).not.toContainText('Sending…');
    expect(state.posts.filter((p) => p.body === 'On its way.')).toHaveLength(1);
  });

  // The box held at the end (DECISIONS 2026-12-30, amended): a long thread at 390×844, and the page
  // grown above the box with no new message (a row changing, fonts arriving). It grows at the
  // thread's end, below what's on screen once scrolled up, so the browser's own scroll anchoring has
  // nothing to keep in place.
  const openLong = async (page: Page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const long = Array.from({ length: 12 }, (_, i) =>
      row(
        10 + i,
        i % 2 ? 'coach' : 'client',
        `Message ${String(i + 1)}, long enough to wrap onto a second line on a phone.`,
        new Date(Date.now() - (13 - i) * 3600_000).toISOString(),
        { read_at: new Date().toISOString() },
      ),
    );
    await open(page, '/sessions/messages', { rows: long });
    const send = page.getByRole('button', { name: 'Send' });
    await expect(send).toBeInViewport({ ratio: 1 });
    const grow = () =>
      page.evaluate(() => {
        const spacer = document.createElement('div');
        spacer.style.blockSize = '160px';
        document.querySelector('.messages-thread')?.append(spacer);
      });
    // Once the client has moved the page (and the browser's own smooth scroll, for a key, has come
    // to rest), a later change leaves it where they put it.
    const resting = () =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const first = scrollY;
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                resolve(scrollY === first ? first : Number.NaN);
              }),
            );
          }),
      );
    const staysPut = async () => {
      await expect.poll(async () => Number.isFinite(await resting())).toBe(true);
      const at = await page.evaluate(() => scrollY);
      await grow();
      await expect(send).not.toBeInViewport();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(at);
    };
    // The page at rest: nothing arriving, and the moment after the last change past (the screen
    // counts a scroll in the 300 ms after the page moved as the page's own: WebKit pulls the scroll
    // back just after an entrance ends).
    const settled = async () => {
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document
                .getAnimations()
                .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
                .length,
          ),
        )
        .toBe(0);
      await page.waitForTimeout(500);
    };
    return { send, grow, staysPut, settled };
  };

  test('the box stays in view as the page changes under it, until the client scrolls away themselves', async ({
    page,
  }) => {
    const { send, grow, staysPut } = await openLong(page);
    await grow();
    await expect(send).toBeInViewport({ ratio: 1 });
    // A tap on the box keeps it held.
    await page.getByRole('textbox', { name: 'Message to your coach' }).click();
    await grow();
    await expect(send).toBeInViewport({ ratio: 1 });
    // The client scrolls up with the wheel.
    await page.evaluate(() => {
      dispatchEvent(new WheelEvent('wheel', { deltaY: -600 }));
      scrollBy(0, -600);
    });
    await staysPut();
  });

  test('a scroll with no wheel, finger or key (a screen reader’s swipe, find in page) is the client’s own too', async ({
    page,
  }) => {
    const { send, grow, staysPut, settled } = await openLong(page);
    await grow();
    await expect(send).toBeInViewport({ ratio: 1 });
    await settled();
    await page.evaluate(() => {
      scrollBy(0, -600);
    });
    await staysPut();
  });

  test('Tab away from the box, or Page Up on the page, lets the box go', async ({ page }) => {
    const { send, staysPut } = await openLong(page);
    // Back from the box to the link at the top: the page goes to it, and stays there.
    await page.getByRole('textbox', { name: 'Message to your coach' }).focus();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('.messages-back')).toBeFocused();
    await staysPut();

    await page.reload();
    await expect(send).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await page.keyboard.press('PageUp');
    await staysPut();
  });

  test('too long to send: it says how far over, and Send waits', async ({ page }) => {
    await open(page, '/sessions/messages');
    const box = page.getByRole('textbox', { name: 'Message to your coach' });
    await box.fill('a'.repeat(1990));
    await expect(page.getByText('10 characters left')).toBeVisible();
    await box.fill('a'.repeat(2003));
    await expect(page.getByText('3 characters too long')).toBeVisible();
    await expect(box).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  test('in Spanish, with no messages yet, nothing for axe', async ({ page }) => {
    await open(page, '/sessions/messages', { rows: [], locale: 'es' });
    await expect(page.getByRole('heading', { level: 1, name: 'Mensajes' })).toBeVisible();
    await expect(page.getByText('Aún no hay mensajes.')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Mensaje para tu coach' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sesiones' }).first()).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
});
