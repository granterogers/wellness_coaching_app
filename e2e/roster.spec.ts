import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import {
  COACH_ID,
  coachSession,
  json,
  noSeriousAxeViolations,
  openSignedIn,
  routeCoach,
  type Factor,
} from './coach';
import { BACKEND } from './session';

// The coach's roster (brief §7, §10) over routed view rows: who needs attention comes first, each
// flag reads as words, the sparklines say their facts, and a client without consent shows no data.
// The rows' contents come from coach_client_summary, tested in pgTAP (031) and live
// (e2e/live/flags.spec.ts); which changes pulse the coach's channel is tested in pgTAP (032). Here
// a routed WebSocket answers the channel join and sends a pulse.
//
// The flags and "last active" are worked out from each row's own `today` (the client's local date),
// so the rows are written around a fixed Wednesday and nothing depends on the day the test runs.
// Only the invite's age is measured against the browser's clock.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const TODAY = '2026-12-16'; // a Wednesday
const DAY_MS = 86_400_000;

function localDate(offset: number): string {
  return new Date(Date.parse(`${TODAY}T12:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

/** 28 days ending today; `fill` sets a day by its offset from today (0 today, −27 the first). */
function days(fill: (offset: number) => Partial<Record<string, unknown>> = () => ({})) {
  return Array.from({ length: 28 }, (_, i) => ({
    day: localDate(i - 27),
    due: 2,
    done: 2,
    rest: false,
    mood_sum: 4,
    mood_count: 1,
    ...fill(i - 27),
  }));
}

const base = {
  coach_id: COACH_ID,
  timezone: 'UTC',
  status: 'active',
  invited_at: `${localDate(-60)}T09:00:00Z`,
  started_on: localDate(-59),
  today: TODAY,
  programme_id: 'p',
  programme_starts_on: localDate(-22),
  programme_ends_on: localDate(67),
  health_consent: true,
  sees_logs: true,
  last_active_at: `${TODAY}T08:00:00Z`,
  days: days(),
  unheard_voice_notes: 0,
  health_updated: false,
};

const ROWS = [
  { ...base, client_id: 'ana', full_name: 'Ana Ruiz' },
  {
    ...base,
    client_id: 'tomas',
    full_name: 'Tomás Ortega',
    last_active_at: `${localDate(-4)}T10:00:00Z`,
    days: days((o) => (o >= -3 ? { done: 0, mood_count: 0, mood_sum: 0 } : o >= -6 ? { mood_sum: 1 } : {})),
  },
  {
    ...base,
    client_id: 'priya',
    full_name: 'Priya Shah',
    last_active_at: null,
    days: days(() => ({ done: 0, mood_count: 0, mood_sum: 0 })),
  },
  {
    ...base,
    client_id: 'lucia',
    full_name: 'Lucía Marín',
    unheard_voice_notes: 2,
    days: days((o) => (o === -1 ? { rest: true } : {})),
  },
  {
    ...base,
    client_id: 'mei',
    full_name: 'Mei Chen',
    health_consent: false,
    sees_logs: false,
    last_active_at: null,
    days: [],
  },
  {
    ...base,
    client_id: 'sam',
    full_name: 'Sam Patel',
    status: 'invited',
    // Against the browser's clock: five days old whenever the test runs.
    invited_at: new Date(Date.now() - 5 * DAY_MS).toISOString(),
    started_on: null,
    programme_id: null,
    programme_starts_on: null,
    programme_ends_on: null,
    health_consent: false,
    sees_logs: false,
    last_active_at: null,
    days: [],
  },
  {
    ...base,
    client_id: 'nuno',
    full_name: 'Nuno Alves',
    status: 'ended',
    programme_starts_on: localDate(-120),
    programme_ends_on: localDate(-31),
  },
  {
    ...base,
    client_id: 'wendy',
    full_name: 'Withdrawn Invite',
    status: 'withdrawn',
    sees_logs: false,
    days: [],
  },
];

const CURRENT = ['Mei Chen', 'Lucía Marín', 'Tomás Ortega', 'Priya Shah', 'Sam Patel', 'Ana Ruiz'];

/** Answers the realtime socket: joins succeed, heartbeats are acknowledged. */
function fakeRealtime() {
  const joins: { topic: string; payload: { config?: { private?: boolean } } }[] = [];
  let socket: WebSocketRoute | undefined;
  const handler = (ws: WebSocketRoute) => {
    socket = ws;
    ws.onMessage((raw) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(String(raw)) as [
        string | null,
        string,
        string,
        string,
        { config?: { private?: boolean } },
      ];
      if (event === 'phx_join') {
        joins.push({ topic, payload });
        ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
      } else if (event === 'heartbeat') {
        ws.send(JSON.stringify([null, ref, 'phoenix', 'phx_reply', { status: 'ok', response: {} }]));
      }
    });
  };
  /** What the database sends on a change: an empty "roster" broadcast on the coach's topic. */
  const pulse = (topic: string) => {
    socket?.send(
      JSON.stringify([null, null, topic, 'broadcast', { type: 'broadcast', event: 'roster', payload: {} }]),
    );
  };
  return { handler, joins, pulse };
}

async function openRoster(page: Page, rows: () => unknown[] = () => ROWS) {
  const attempted = await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
  const asked: string[] = [];
  await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, async (route) => {
    asked.push(route.request().url());
    await json(200, rows())(route);
  });
  const realtime = fakeRealtime();
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, realtime.handler);
  await openSignedIn(page, coachSession('aal2', FACTORS));
  return { attempted, asked, realtime };
}

const CAPTION = 'Your clients, those needing attention first';
const clientNames = (page: Page) =>
  page.getByRole('table', { name: CAPTION }).locator('tbody th .roster-name');
const row = (page: Page, name: string) =>
  page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(name) }) });

test.describe('roster', () => {
  test('clients needing attention come first, each flag in words @core', async ({ page }) => {
    const { attempted, asked } = await openRoster(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
    // The page's title names the roster.
    await expect(page.getByRole('region', { name: 'Clients', exact: true })).toBeVisible();
    // Consent, then voice note, then no activity (more flags first), then the invite; Ana has none.
    await expect(clientNames(page)).toHaveText(CURRENT);
    await expect(row(page, 'Mei Chen').getByRole('listitem')).toHaveText(['No health-data consent']);
    await expect(row(page, 'Lucía Marín').getByRole('listitem')).toHaveText(['Voice or video note to hear']);
    await expect(row(page, 'Tomás Ortega').getByRole('listitem')).toHaveText([
      'No activity',
      'Mood dropping',
      'Low week',
    ]);
    await expect(row(page, 'Priya Shah').getByRole('listitem')).toHaveText(['No activity', 'Low week']);
    await expect(row(page, 'Sam Patel').getByRole('listitem')).toHaveText(['Invite not accepted']);
    await expect(row(page, 'Ana Ruiz').getByRole('listitem')).toHaveCount(0);

    // Programme day (short for the eye, in words for a screen reader), the sparklines' facts, last
    // active and voice notes.
    const ana = row(page, 'Ana Ruiz');
    await expect(ana.getByRole('cell', { name: 'Day 23 of 90', exact: true })).toContainText('D23/90');
    await expect(ana.getByRole('img', { name: '28 of 28 practices done in the last 14 days' })).toBeVisible();
    await expect(
      ana.getByRole('img', { name: 'Average feeling 4.0 out of 5 in the last 14 days' }),
    ).toBeVisible();
    await expect(ana.getByRole('cell', { name: 'Today', exact: true })).toBeVisible();
    await expect(ana.locator('td').last()).toHaveText('0');
    const lucia = row(page, 'Lucía Marín');
    await expect(
      lucia.getByRole('img', { name: '26 of 26 practices done in the last 14 days' }),
    ).toBeVisible();
    await expect(lucia.locator('td').last()).toHaveText('2');
    await expect(row(page, 'Tomás Ortega').getByRole('cell', { name: '4 days ago' })).toBeVisible();
    const priya = row(page, 'Priya Shah');
    await expect(
      priya.getByRole('img', { name: '0 of 28 practices done in the last 14 days' }),
    ).toBeVisible();
    await expect(priya.getByRole('img', { name: 'No feelings shared in the last 14 days' })).toBeVisible();
    // Nothing in the summary's window, though coaching began long before: not "not yet".
    await expect(priya.getByRole('cell', { name: 'Nothing in the last 28 days' })).toBeVisible();

    // Without consent: no figures at all, said in words. An invite has nothing yet, and its status
    // isn't repeated beside the flag that says it.
    await expect(row(page, 'Mei Chen').getByRole('cell', { name: 'Not shared', exact: true })).toBeVisible();
    await expect(row(page, 'Mei Chen').getByRole('img')).toHaveCount(0);
    await expect(row(page, 'Sam Patel').getByText('Invited', { exact: true })).toHaveCount(0);
    await expect(row(page, 'Sam Patel').getByRole('cell', { name: 'Not started yet' })).toBeVisible();

    // Past clients apart, with a programme that has finished; a withdrawn invite isn't a client.
    await expect(page.getByRole('heading', { level: 2, name: 'Past clients' })).toBeVisible();
    const past = page.getByRole('table', { name: 'Clients whose coaching has ended' });
    await expect(past.getByRole('rowheader')).toHaveText([/Nuno Alves/]);
    await expect(past.getByRole('cell', { name: 'Finished', exact: true })).toBeVisible();
    await expect(page.getByText('Withdrawn Invite')).toHaveCount(0);

    // Only the coach's own rows are asked for (RLS decides the rest).
    expect(asked.length).toBeGreaterThan(0);
    for (const url of asked) expect(new URL(url).searchParams.get('coach_id')).toBe(`eq.${COACH_ID}`);
    expect(attempted).toEqual([]);
    await noSeriousAxeViolations(page);
  });

  test('app members are listed apart, out of Needs attention (DECISIONS 2026-12-24)', async ({ page }) => {
    const quiet = days(() => ({ done: 0, mood_count: 0, mood_sum: 0 }));
    await openRoster(page, () => [
      ...ROWS,
      {
        ...base,
        client_id: 'zoe',
        full_name: 'Zoe Hart',
        member_since: localDate(-20),
        days: quiet,
        last_active_at: null,
      },
      { ...base, client_id: 'yan', full_name: 'Yan Li', member_since: localDate(-5), unheard_voice_notes: 1 },
    ]);
    await expect(clientNames(page)).toHaveText(CURRENT);
    await expect(page.getByRole('heading', { level: 2, name: 'App members' })).toBeVisible();
    const members = page.getByRole('table', { name: 'Clients who keep the app without coaching' });
    // A voice note waiting is the only thing that asks for the coach, so Yan comes first.
    await expect(members.getByRole('rowheader')).toHaveText([/Yan Li/, /Zoe Hart/]);
    await expect(row(page, 'Zoe Hart').locator('.roster-flag')).toHaveCount(0);
    await expect(row(page, 'Yan Li').locator('td').last()).toHaveText('1');
    await noSeriousAxeViolations(page);
  });

  test('a pulse on the coach’s private channel refetches the roster @core', async ({ page }) => {
    let rows = ROWS;
    const { asked, realtime } = await openRoster(page, () => rows);
    await expect(clientNames(page)).toHaveText(CURRENT);
    await expect.poll(() => realtime.joins.length).toBe(1);
    const [join] = realtime.joins;
    expect(join?.topic).toBe(`realtime:roster:${COACH_ID}`);
    expect(join?.payload.config?.private).toBe(true);
    // Joining doesn't refetch: the roster has just loaded.
    expect(asked).toHaveLength(1);
    const before = asked.length;

    // Ana sends a voice note: the database pulses, the roster refetches through RLS and she moves up.
    rows = ROWS.map((r) => (r.client_id === 'ana' ? { ...r, unheard_voice_notes: 1 } : r));
    realtime.pulse(join?.topic ?? '');
    realtime.pulse(join?.topic ?? '');
    realtime.pulse(join?.topic ?? '');
    await expect(row(page, 'Ana Ruiz').getByRole('listitem')).toHaveText(['Voice or video note to hear']);
    await expect(clientNames(page)).toHaveText([
      'Mei Chen',
      'Ana Ruiz',
      'Lucía Marín',
      'Tomás Ortega',
      'Priya Shah',
      'Sam Patel',
    ]);
    // A burst of pulses is one refetch.
    expect(asked.length).toBe(before + 1);
  });

  // The coach in Kolkata (UTC+05:30), so the coach's own time can't be mistaken for UTC or the
  // client's zone (every row here is in UTC).
  test.describe('next session', () => {
    test.use({ timezoneId: 'Asia/Kolkata' });
    test('each client’s next session, in the coach’s time; a pulse brings a new one in', async ({ page }) => {
      await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00Z`));
      let sessions = [
        // Ana's soonest of two; Lucía's under way; Priya's on the next day in Kolkata, not in UTC;
        // Tomás's already over (left out).
        { client_id: 'ana', starts_at: '2026-12-18T10:00:00Z', ends_at: '2026-12-18T10:50:00Z' },
        { client_id: 'ana', starts_at: '2026-12-22T09:30:00Z', ends_at: '2026-12-22T10:20:00Z' },
        { client_id: 'lucia', starts_at: '2026-12-16T11:30:00Z', ends_at: '2026-12-16T12:20:00Z' },
        { client_id: 'priya', starts_at: '2026-12-18T23:30:00Z', ends_at: '2026-12-19T00:20:00Z' },
        { client_id: 'tomas', starts_at: '2026-12-16T09:00:00Z', ends_at: '2026-12-16T09:50:00Z' },
      ];
      const askedSessions: string[] = [];
      const { attempted, realtime } = await openRoster(page);
      await page.route(`${BACKEND}/rest/v1/sessions*`, async (route) => {
        askedSessions.push(route.request().url());
        await json(200, sessions)(route);
      });
      await page.reload();
      // (The fixed clock makes Sam's invite new, so the order differs: not what this test is about.)
      await expect(row(page, 'Ana Ruiz')).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Next session' }).first()).toBeVisible();
      const next = (name: string) => row(page, name).locator('td').nth(-2);
      await expect(next('Ana Ruiz')).toHaveText(/^Fri,? 18 Dec 15:30$/);
      await expect(next('Ana Ruiz').locator('time')).toHaveAttribute('datetime', '2026-12-18T10:00:00Z');
      await expect(next('Lucía Marín')).toHaveText(/^Wed,? 16 Dec 17:00 \(under way\)$/);
      await expect(next('Priya Shah')).toHaveText(/^Sat,? 19 Dec 05:00$/);
      await expect(next('Tomás Ortega')).toContainText('Nothing to show');
      await expect(next('Mei Chen')).toContainText('Nothing to show');
      // Only the coach's own scheduled sessions not yet over are asked for, soonest first.
      const url = new URL(askedSessions[0] ?? '');
      expect(url.searchParams.get('coach_id')).toBe(`eq.${COACH_ID}`);
      expect(url.searchParams.get('status')).toBe('eq.scheduled');
      expect(url.searchParams.get('ends_at')).toBe('gt.2026-12-16T12:00:00.000Z');
      expect(url.searchParams.get('order')).toBe('starts_at.asc');

      // A session booked for Mei: the database pulses and the column catches up.
      sessions = [
        ...sessions,
        { client_id: 'mei', starts_at: '2027-01-07T15:00:00Z', ends_at: '2027-01-07T15:50:00Z' },
      ];
      await expect.poll(() => realtime.joins.length).toBeGreaterThan(0);
      realtime.pulse(realtime.joins.at(-1)?.topic ?? '');
      // Next year, so the year shows.
      await expect(next('Mei Chen')).toHaveText(/^Thu,? 7 Jan 2027 20:30$/);
      // One shape whatever the year: the year is added after the same words, so a comma after the
      // weekday (WebKit writes one, Chromium doesn't) is there for both or neither.
      const comma = (await next('Ana Ruiz').innerText()).startsWith('Fri,') ? ',' : '';
      await expect(next('Mei Chen')).toHaveText(`Thu${comma} 7 Jan 2027 20:30`);
      expect(attempted).toEqual([]);
    });

    test('a failed load says so in the column; the roster itself is there', async ({ page }) => {
      const { attempted } = await openRoster(page);
      await page.route(`${BACKEND}/rest/v1/sessions*`, json(500, { message: 'down' }));
      await page.reload();
      await expect(row(page, 'Ana Ruiz')).toBeVisible();
      await expect(row(page, 'Ana Ruiz').locator('td').nth(-2)).toHaveText('Couldn’t load', {
        timeout: 15_000,
      });
      await expect(row(page, 'Mei Chen').locator('td').nth(-2)).toHaveText('Couldn’t load');
      expect(attempted).toEqual([]);
    });

    test('in Spanish', async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
      });
      await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00Z`));
      await openRoster(page);
      await page.route(
        `${BACKEND}/rest/v1/sessions*`,
        json(200, [{ client_id: 'ana', starts_at: '2026-12-18T10:00:00Z', ends_at: '2026-12-18T10:50:00Z' }]),
      );
      await page.reload();
      await expect(page.getByRole('columnheader', { name: 'Próxima sesión' }).first()).toBeVisible();
      await expect(row(page, 'Ana Ruiz').locator('td').nth(-2)).toHaveText(/^vie,? 18 dic 15:30$/);
    });
  });

  test('in Spanish, with dark mode', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openRoster(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Clientes' })).toBeVisible();
    await expect(page.getByText('Sin consentimiento de datos de salud', { exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Hace 4 días' })).toBeVisible();
    await expect(
      row(page, 'Ana Ruiz').getByRole('cell', { name: 'Día 23 de 90', exact: true }),
    ).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('on a phone the table scrolls in its own region, never the page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openRoster(page);
    await expect(clientNames(page)).toHaveCount(CURRENT.length);
    const region = page.getByRole('region', { name: CAPTION });
    await expect(region).toBeVisible();
    await expect(region).toHaveAttribute('tabindex', '0');
    const sideways = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });
    expect(sideways).toBeLessThanOrEqual(0);
    // The client column stays in view while the rest scrolls.
    await region.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await expect(row(page, 'Ana Ruiz').getByRole('rowheader')).toBeInViewport();
  });

  test('on a wide screen the table fits: no scrolling region, no extra tab stop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openRoster(page);
    await expect(clientNames(page)).toHaveCount(CURRENT.length);
    await expect(page.getByRole('region', { name: CAPTION })).toHaveCount(0);
    await expect(page.locator('.roster-scroll[tabindex]')).toHaveCount(0);
  });

  test('a roster wider than the phone is marked for its edge shade; one that fits is not', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openRoster(page);
    await expect(page.getByRole('region', { name: CAPTION })).toHaveAttribute('data-overflows', 'true');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator('.roster-scroll[data-overflows]')).toHaveCount(0);
  });

  test('on a phone, client names and the coach’s links are a comfortable tap size', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openRoster(page);
    await expect(clientNames(page)).toHaveCount(CURRENT.length);
    const links = [
      row(page, 'Ana Ruiz').getByRole('link', { name: 'Ana Ruiz' }),
      ...(await page.getByRole('navigation').getByRole('link').all()),
    ];
    for (const link of links) {
      const box = await link.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
  });

  test('no clients yet: a calm empty state', async ({ page }) => {
    await openRoster(page, () => []);
    await expect(page.getByText('No clients yet')).toBeVisible();
    await expect(page.getByText('Invite your first client below.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Invite a client' })).toBeVisible();
  });

  test('a failed load offers a retry that works', async ({ page }) => {
    await routeCoach(page, { factors: FACTORS });
    await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
    // Every load fails, the query's own retry included, until the coach asks again.
    let down = true;
    await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, async (route) => {
      await (down ? json(500, { message: 'down' }) : json(200, ROWS))(route);
    });
    await openSignedIn(page, coachSession('aal2', FACTORS));
    await expect(page.getByText('Your clients didn’t load')).toBeVisible();
    down = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(clientNames(page)).toHaveCount(CURRENT.length);
  });
});

test.describe('coach home: parts with their own address', () => {
  test('/coach/members, /coach/past and /coach/invite open at that part', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await openRoster(page, () => [
      ...ROWS,
      { ...base, client_id: 'zoe', full_name: 'Zoe Hart', member_since: localDate(-20) },
    ]);
    const parts: [string, string][] = [
      ['/coach/members', 'App members'],
      ['/coach/past', 'Past clients'],
      ['/coach/invite', 'Invite a client'],
    ];
    for (const [path, name] of parts) {
      await page.goto(path);
      const heading = page.getByRole('heading', { level: 2, name });
      await expect(heading, path).toBeFocused();
      await expect(heading, path).toBeInViewport();
    }
  });

  test('a coach already typing when the list arrives keeps their place and every letter', async ({
    page,
  }) => {
    await openRoster(page);
    await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, async (route) => {
      await new Promise((r) => setTimeout(r, 2000));
      await route.fallback();
    });
    await page.goto('/coach/past');
    const email = page.getByRole('textbox', { name: /email/i });
    await email.click();
    await email.pressSequentially('ana@example.com', { delay: 120 });
    await expect(page.getByRole('heading', { level: 2, name: 'Past clients' })).toBeVisible();
    await expect(email).toBeFocused();
    await expect(email).toHaveValue('ana@example.com');
  });
});
