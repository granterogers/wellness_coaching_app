import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BACKEND, blockBackend, signIn } from './session';

// The client's Sessions tab (brief §8, Phase 6.3) against routed Supabase answers: the next
// session in their own time zone with a countdown, its joining link and a calendar file, what's
// coming up (cancelled ones marked) and past sessions. Every call is routed; anything else is refused.

test.use({ serviceWorkers: 'block', timezoneId: 'Europe/London' });

/** Thursday 17 December 2026, 09:00 in London. */
const NOW = new Date('2026-12-17T09:00:00Z');

interface Row {
  id: string;
  starts_at: string;
  ends_at: string;
  status: 'scheduled' | 'cancelled' | 'completed' | 'superseded';
  source: 'manual' | 'calendly';
  meeting_url: string | null;
  rescheduled_from: string | null;
}

const session = (id: string, startsAt: string, over: Partial<Row> = {}): Row => ({
  id,
  starts_at: startsAt,
  ends_at: new Date(Date.parse(startsAt) + 50 * 60_000).toISOString(),
  status: 'scheduled',
  source: 'manual',
  meeting_url: null,
  rescheduled_from: null,
  ...over,
});

const NEXT_ID = '11111111-1111-4111-8111-111111111111';

/** Tomorrow 10:00 (next), a cancelled one after it, a later one, and three past (one superseded). */
function sample(): Row[] {
  return [
    session(NEXT_ID, '2026-12-18T10:00:00Z', { meeting_url: 'https://meet.example.com/abc' }),
    session('22222222-2222-4222-8222-222222222222', '2026-12-22T10:00:00Z', { status: 'cancelled' }),
    session('33333333-3333-4333-8333-333333333333', '2027-01-05T15:30:00Z'),
    session('44444444-4444-4444-8444-444444444444', '2026-12-10T10:00:00Z', { status: 'completed' }),
    session('55555555-5555-4555-8555-555555555555', '2026-12-03T10:00:00Z', { status: 'cancelled' }),
    session('66666666-6666-4666-8666-666666666666', '2026-12-01T10:00:00Z', { status: 'superseded' }),
  ];
}

async function open(
  page: Page,
  rows: Row[] | 'fail',
  { timezone = 'Europe/London', locale = 'en' }: { timezone?: string; locale?: string } = {},
) {
  const attempted = await blockBackend(page);
  const answer = (body: unknown) => (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(`${BACKEND}/rest/v1/profiles*`, answer({ full_name: 'Ana López', timezone, locale }));
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    answer({ reminders_enabled: true, theme: 'system' }),
  );
  await page.route(`${BACKEND}/rest/v1/current_consents*`, answer([]));
  const reads: string[] = [];
  const state = { rows, offline: false };
  await page.route(`${BACKEND}/rest/v1/sessions*`, async (route) => {
    reads.push(route.request().url());
    if (state.offline) return route.abort('internetdisconnected');
    if (state.rows === 'fail') return route.fulfill({ status: 500, body: '{}' });
    return answer(state.rows)(route);
  });
  if (locale === 'es')
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
  await signIn(page);
  await page.clock.install({ time: NOW });
  await page.goto('/sessions');
  return { attempted, reads, state };
}

test.describe('client sessions @core', () => {
  test('shows the next session with a countdown, its link and a calendar file', async ({ page }) => {
    const { reads } = await open(page, sample());
    const next = page.getByRole('region', { name: 'Next session' });
    await expect(next).toContainText('Friday 18 December');
    await expect(next).toContainText('10:00–10:50');
    await expect(next).toContainText('Starts tomorrow');

    const join = next.getByRole('link', { name: 'Join session' });
    await expect(join).toHaveAttribute('href', 'https://meet.example.com/abc');
    await expect(join).toHaveAttribute('target', '_blank');
    await expect(join).toHaveAttribute('rel', /noopener/);

    const calendar = next.getByRole('link', { name: 'Add to calendar' });
    await expect(calendar).toHaveAttribute('download', 'session-2026-12-18.ics');
    const href = (await calendar.getAttribute('href')) ?? '';
    expect(href.startsWith('data:text/calendar;charset=utf-8,')).toBe(true);
    const ics = decodeURIComponent(href.slice(href.indexOf(',') + 1));
    expect(ics).toContain(`UID:${NEXT_ID}@grantrogerswellness.com`);
    expect(ics).toContain('DTSTART:20261218T100000Z');
    expect(ics).toContain('DTEND:20261218T105000Z');
    expect(ics).toContain('SUMMARY:Coaching session · GR Wellness');
    expect(ics).toContain('URL:https://meet.example.com/abc');

    // Only the client's own sessions, and only the columns the screen shows.
    expect(reads.length).toBeGreaterThan(0);
    for (const url of reads) {
      const q = new URL(url).searchParams;
      expect(q.get('select')).toBe('id,starts_at,ends_at,status,source,meeting_url,rescheduled_from');
      expect(q.get('client_id')).toMatch(/^eq\./);
    }

    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('lists what is coming up and what has passed, cancelled ones marked', async ({ page }) => {
    await open(page, sample());
    const later = page.getByRole('region', { name: 'Coming up' }).getByRole('listitem');
    await expect(later).toHaveCount(2);
    await expect(later.nth(0)).toContainText('Tuesday 22 December');
    await expect(later.nth(0)).toContainText('10:00–10:50 · Cancelled');
    // Next year's session says its year.
    await expect(later.nth(1)).toContainText('Tuesday 5 January 2027');
    await expect(later.nth(1)).toContainText('15:30–16:20');
    await expect(later.nth(1)).not.toContainText('Cancelled');

    const past = page.getByRole('region', { name: 'Past sessions' }).getByRole('listitem');
    // The superseded one (moved to another time) isn't shown.
    await expect(past).toHaveCount(2);
    await expect(past.nth(0)).toContainText('Thursday 10 December');
    await expect(past.nth(0)).toContainText('10:00–10:50 · Done');
    await expect(past.nth(1)).toContainText('Thursday 3 December');
    await expect(past.nth(1)).toContainText('Cancelled');
    await expect(page.getByText(/as set in Me/)).toHaveCount(0);
  });

  test('shows five past sessions, then the rest on request', async ({ page }) => {
    const rows = Array.from({ length: 7 }, (_, i) =>
      session(
        `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${i}`,
        new Date(Date.parse('2026-12-14T10:00:00Z') - i * 7 * 86_400_000).toISOString(),
        {
          status: 'completed',
        },
      ),
    );
    await open(page, rows);
    const past = page.getByRole('region', { name: 'Past sessions' });
    await expect(past.getByRole('listitem')).toHaveCount(5);
    await past.getByRole('button', { name: 'Show 2 earlier sessions' }).click();
    await expect(past.getByRole('listitem')).toHaveCount(7);
    await expect(past.getByRole('button')).toHaveCount(0);
    // Focus lands on the first session the button brought in.
    await expect(past.getByRole('listitem').nth(5)).toBeFocused();
  });

  test('says when nothing is booked', async ({ page }) => {
    await open(page, [session('44444444-4444-4444-8444-444444444444', '2026-12-10T10:00:00Z')]);
    await expect(page.getByText('Nothing booked just now.')).toBeVisible();
    await expect(page.getByText('Your next session will show here.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Next session' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Past sessions' }).getByRole('listitem')).toHaveCount(1);
  });

  test('says when there has never been a session', async ({ page }) => {
    await open(page, []);
    await expect(page.getByText('No sessions booked yet.')).toBeVisible();
    await expect(page.getByText('When your first session is booked, it’ll show here.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Past sessions' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Next session' })).toHaveCount(0);
  });

  test('counts down in hours and minutes on the day, then says it is happening', async ({ page }) => {
    await open(page, [
      session(NEXT_ID, '2026-12-17T11:30:00Z'),
      session('22222222-2222-4222-8222-222222222222', '2026-12-17T09:10:00Z', {
        meeting_url: 'https://meet.example.com/now',
      }),
    ]);
    // 09:10 first: ten minutes away (the 11:30 one waits under Coming up).
    const next = page.getByRole('region', { name: 'Next session' });
    await expect(next).toContainText('Starts in 10 minutes');
    await page.clock.runFor(15 * 60_000);
    await expect(next).toContainText('Happening now');
    // Nothing to add to a calendar now; the link matters most, so it stays.
    await expect(next.getByRole('link', { name: 'Add to calendar' })).toHaveCount(0);
    await expect(next.getByRole('link', { name: 'Join session' })).toHaveAttribute(
      'href',
      'https://meet.example.com/now',
    );
    // Once it ends (10:00), the 11:30 one is next: 1 hour and 25 minutes away, so "in 1 hour".
    await page.clock.runFor(50 * 60_000);
    await expect(next).toContainText('Starts in 1 hour');
    await expect(next).toContainText('11:30–12:20');
  });

  test('keeps to the zone in their settings, says so, and speaks Spanish', async ({ page }) => {
    await open(page, sample(), { timezone: 'America/New_York', locale: 'es' });
    const next = page.getByRole('region', { name: 'Próxima sesión' });
    await expect(next).toContainText('Viernes, 18 de diciembre');
    await expect(next).toContainText('05:00–05:50');
    await expect(next).toContainText('Empieza mañana');
    await expect(next.getByRole('link', { name: 'Unirte a la sesión' })).toBeVisible();
    await expect(next.getByRole('link', { name: 'Añadir al calendario' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Más adelante' })).toContainText('Cancelada');
    await expect(page.getByRole('region', { name: 'Sesiones pasadas' })).toContainText('Realizada');
    // The zone by its name for people (the engine's, "hora oriental") and its city, never its id.
    await expect(next.locator('.sessions-zone')).toHaveText(
      /^Zona horaria: [^/_]+ \(New York\), según tus ajustes en Yo\.$/,
    );
  });

  test('a failed load says so calmly and tries again', async ({ page }) => {
    const { state } = await open(page, 'fail');
    await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible();
    const retry = page.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeVisible();
    state.rows = sample();
    await retry.click();
    await expect(page.getByRole('region', { name: 'Next session' })).toContainText('Starts tomorrow');
  });

  test('a moved session keeps its calendar event', async ({ page }) => {
    const first = '77777777-7777-4777-8777-777777777777';
    await open(page, [
      session(first, '2026-12-16T10:00:00Z', { status: 'superseded', source: 'calendly' }),
      session('88888888-8888-4888-8888-888888888888', '2026-12-17T10:00:00Z', {
        status: 'superseded',
        source: 'calendly',
        rescheduled_from: first,
      }),
      session(NEXT_ID, '2026-12-18T10:00:00Z', {
        source: 'calendly',
        rescheduled_from: '88888888-8888-4888-8888-888888888888',
      }),
    ]);
    const href =
      (await page
        .getByRole('region', { name: 'Next session' })
        .getByRole('link', { name: 'Add to calendar' })
        .getAttribute('href')) ?? '';
    const ics = decodeURIComponent(href.slice(href.indexOf(',') + 1));
    expect(ics).toContain(`UID:${first}@grantrogerswellness.com`);
    expect(ics).toContain('DTSTART:20261218T100000Z');
    // Moved sessions aren't listed as past.
    await expect(page.getByRole('region', { name: 'Past sessions' })).toHaveCount(0);
  });

  test('keeps the next session and its link on the device when the back end is out of reach', async ({
    page,
  }) => {
    const { state, reads } = await open(page, sample());
    const next = page.getByRole('region', { name: 'Next session' });
    await expect(next).toContainText('Starts tomorrow');
    state.offline = true;
    // Long enough for the saved copy to be written and to count as stale, so opening again asks.
    await page.clock.runFor(60_000);
    const before = reads.length;
    await page.reload();
    await expect(next).toContainText('Friday 18 December');
    await expect(next).toContainText('Starts tomorrow');
    await expect(next.getByRole('link', { name: 'Join session' })).toHaveAttribute(
      'href',
      'https://meet.example.com/abc',
    );
    await expect.poll(() => reads.length).toBeGreaterThan(before);
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  });
});

test.describe('booking with the coach', () => {
  const LINK = 'https://calendly.com/coach/session';

  async function withLink(page: Page, rows: Row[], link: string | null) {
    const opened = await open(page, rows);
    await page.route(`${BACKEND}/rest/v1/rpc/my_booking_link*`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(link) }),
    );
    await page.reload();
    return opened;
  }

  test('@core nothing booked: Book a session opens the coach’s link with the client’s details', async ({
    page,
  }) => {
    await withLink(page, [], LINK);
    const book = page.getByRole('link', { name: /^Book a session/ });
    await expect(book).toHaveClass(/btn-primary/);
    await expect(book).toHaveAttribute('target', '_blank');
    await expect(book).toHaveAttribute('rel', 'noopener noreferrer');
    const url = new URL((await book.getAttribute('href')) ?? '');
    expect(url.origin + url.pathname).toBe(LINK);
    expect(url.searchParams.get('name')).toBe('Ana López');
    expect(url.searchParams.get('email')).toBe('ana@example.com');
    expect(url.searchParams.get('utm_content')).toMatch(/^[0-9a-f-]{36}$/);
    await expect(page.getByText('Book a time that suits you and it’ll show here.')).toBeVisible();
  });

  test('a session booked: a quieter Book another, after what is coming up', async ({ page }) => {
    await withLink(page, sample(), LINK);
    const book = page.getByRole('link', { name: /^Book another session/ });
    await expect(book).toHaveClass(/btn-secondary/);
    // The next session was added by hand: no Calendly email to move it with.
    await expect(page.getByText('use the link in your Calendly email')).toHaveCount(0);
    // After what's coming up, so the dates stay in order.
    await expect(page.locator('.sessions-list + .sessions-book')).toHaveCount(1);
    // Join stays the one primary action on the screen.
    await expect(page.locator('.btn-primary')).toHaveCount(1);
    await expect(page.locator('.btn-primary')).toHaveText('Join session');
    expect(
      (await new AxeBuilder({ page }).analyze()).violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical',
      ),
    ).toEqual([]);
  });

  test('a Calendly booking says where to move or cancel it', async ({ page }) => {
    const rows = sample().map((r) => (r.id === NEXT_ID ? { ...r, source: 'calendly' as const } : r));
    await withLink(page, rows, LINK);
    await expect(
      page
        .getByRole('region', { name: 'Next session' })
        .getByText('To move or cancel this session, use the link in your Calendly email.'),
    ).toBeVisible();
  });

  test('only past sessions: Book a session is the main action', async ({ page }) => {
    await withLink(page, sample().slice(3), LINK);
    await expect(page.getByText('Nothing booked just now.')).toBeVisible();
    await expect(page.getByRole('link', { name: /^Book a session/ })).toHaveClass(/btn-primary/);
  });

  test('no link (none set, or coaching not open): no Book button', async ({ page }) => {
    await withLink(page, sample(), null);
    await expect(page.getByRole('region', { name: 'Next session' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Book/ })).toHaveCount(0);
  });
});

test.describe('Sessions never loaded on this device', () => {
  test('offline, it says the sessions will show once back online, then shows them', async ({
    page,
    context,
  }) => {
    await blockBackend(page);
    const answer = (body: unknown) => (route: Route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route(
      `${BACKEND}/rest/v1/profiles*`,
      answer({ full_name: 'Ana López', timezone: 'Europe/London', locale: 'en' }),
    );
    await page.route(
      `${BACKEND}/rest/v1/client_settings*`,
      answer({ reminders_enabled: true, theme: 'system' }),
    );
    await page.route(`${BACKEND}/rest/v1/current_consents*`, answer([]));
    // The first read goes out as the connection drops; nothing gets through until it's back.
    const net = { offline: false, dropped: false };
    await page.route(`${BACKEND}/rest/v1/sessions*`, async (route) => {
      if (!net.dropped) {
        net.dropped = true;
        net.offline = true;
        await context.setOffline(true);
      }
      if (net.offline) return route.abort('internetdisconnected');
      return answer(sample())(route);
    });
    await signIn(page);
    await page.clock.install({ time: NOW });
    await page.goto('/sessions');
    await expect(page.getByText('Your sessions will show here when you’re back online.')).toBeVisible();
    await expect(page.getByText('You’re offline')).toBeVisible();
    await expect(page.locator('.skeleton')).toHaveCount(0);

    net.offline = false;
    await context.setOffline(false);
    await expect(page.getByRole('region', { name: 'Next session' })).toContainText('Starts tomorrow');
  });

  test('while they load, the placeholder says it is the sessions loading', async ({ page }) => {
    await blockBackend(page);
    // Held, so the placeholder stays up long enough to read.
    await page.route(`${BACKEND}/rest/v1/**`, () => undefined);
    await signIn(page);
    await page.goto('/sessions');
    await expect(page.locator('.skeleton[role="status"]')).toHaveText('Loading your sessions');
  });
});

test.describe('Sessions on a device that spells its zone the old way', () => {
  test.use({ timezoneId: 'Asia/Calcutta' });

  test('Asia/Calcutta on the device and Asia/Kolkata in Me are the same zone: no hint', async ({ page }) => {
    await open(page, sample(), { timezone: 'Asia/Kolkata' });
    const next = page.getByRole('region', { name: 'Next session' });
    await expect(next).toContainText('Starts tomorrow');
    await expect(page.locator('.sessions-zone')).toHaveCount(0);
  });
});
