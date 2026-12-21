import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  API,
  type Booking,
  type CalendlyResponse,
  handleSync,
  handleWebhook,
  MAX_REQUESTS,
  sameLink,
  SIGNATURE_TOLERANCE_S,
  syncCalendly,
  type SyncDeps,
  toBooking,
  verifySignature,
} from './calendly.ts';

const KEY = 'a-test-signing-key-of-at-least-thirty-two-characters';
const SECRET = 'a-shared-secret-of-at-least-thirty-two-characters';
const NOW_S = 1_800_000_000;
const HOOK = 'https://project.example.test/functions/v1/calendly-webhook';
const ET = `${API}/event_types/ETC`;
const USER = `${API}/users/U1`;
const ORG = `${API}/organizations/O1`;

async function sign(raw: string, t = NOW_S, key = KEY): Promise<string> {
  const k = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${t}.${raw}`));
  return `t=${t},v1=${[...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** A delivery shaped like Calendly's (fields the app doesn't read included). */
function delivery(event: string, payload: Record<string, unknown> = {}) {
  return JSON.stringify({
    event,
    created_at: '2027-01-11T08:00:00.000000Z',
    created_by: USER,
    payload: {
      uri: `${API}/scheduled_events/EV1/invitees/IN1`,
      email: 'client@example.test',
      first_name: null,
      last_name: null,
      name: 'A Client',
      status: event === 'invitee.canceled' ? 'canceled' : 'active',
      timezone: 'Europe/London',
      event: `${API}/scheduled_events/EV1`,
      tracking: {
        utm_campaign: null,
        utm_source: null,
        utm_medium: null,
        utm_content: 'client-id',
        utm_term: null,
      },
      rescheduled: false,
      old_invitee: null,
      new_invitee: null,
      questions_and_answers: [],
      scheduled_event: {
        uri: `${API}/scheduled_events/EV1`,
        name: 'Coaching session',
        status: 'active',
        start_time: '2027-01-13T10:00:00.000000Z',
        end_time: '2027-01-13T10:50:00.000000Z',
        event_type: ET,
        location: { type: 'zoom', status: 'pushed', join_url: 'https://zoom.example.test/j/1' },
        invitees_counter: { total: 1, active: 1, limit: 1 },
      },
      ...payload,
    },
  });
}

const post = (raw: string, signature?: string) =>
  new Request('http://local/calendly-webhook', {
    method: 'POST',
    headers: signature === undefined ? {} : { 'calendly-webhook-signature': signature },
    body: raw,
  });

function webhook(answer: (b: Booking) => Promise<string> = () => Promise.resolve('created')) {
  const applied: Booking[] = [];
  const apply = (b: Booking) => {
    applied.push(b);
    return answer(b);
  };
  const run = (req: Request) => handleWebhook(req, { signingKey: KEY, apply, nowS: () => NOW_S });
  return { applied, run };
}

Deno.test('the signature: HMAC-SHA256 of "<t>." and the raw body, in hex, within five minutes', async () => {
  const raw = delivery('invitee.created');
  assert(await verifySignature(await sign(raw), raw, KEY, NOW_S));
  assert(
    await verifySignature(await sign(raw), raw, KEY, NOW_S + SIGNATURE_TOLERANCE_S),
    'at the edge of the window',
  );
  assert(
    !(await verifySignature(await sign(raw), raw, KEY, NOW_S + SIGNATURE_TOLERANCE_S + 1)),
    'a replay later',
  );
  assert(
    !(await verifySignature(await sign(raw), raw, KEY, NOW_S - SIGNATURE_TOLERANCE_S - 1)),
    'or signed ahead',
  );
  assert(!(await verifySignature(await sign(raw, NOW_S, KEY + 'x'), raw, KEY, NOW_S)), 'another key');
  assert(!(await verifySignature(await sign(raw), raw + ' ', KEY, NOW_S)), 'a body changed by one byte');
  assert(
    !(await verifySignature(await sign(raw), JSON.stringify(JSON.parse(raw), null, 1), KEY, NOW_S)),
    'or re-serialised',
  );
  const v1 = (await sign(raw)).split(',')[1];
  assert(
    await verifySignature(`t=${NOW_S},v1=${'0'.repeat(64)},${v1}`, raw, KEY, NOW_S),
    'any one v1 may match',
  );
  for (const bad of [null, '', `t=${NOW_S}`, v1 ?? '', `t=soon,${v1}`, `t=${NOW_S},v1=XYZ`]) {
    assert(!(await verifySignature(bad, raw, KEY, NOW_S)), `malformed: ${bad}`);
  }
  assert(
    !(await verifySignature(await sign(raw, NOW_S, 'short'), raw, 'short', NOW_S)),
    'a short key is never accepted',
  );
});

Deno.test('the webhook refuses what isn’t a signed POST, and says so when unconfigured', async () => {
  const raw = delivery('invitee.created');
  const { applied, run } = webhook();
  assertEquals(
    (
      await handleWebhook(post(raw, await sign(raw)), {
        signingKey: 'short',
        apply: () => Promise.resolve(''),
        nowS: () => NOW_S,
      })
    ).status,
    503,
  );
  assertEquals(
    (await handleWebhook(post(raw, await sign(raw)), { signingKey: KEY, apply: null, nowS: () => NOW_S }))
      .status,
    503,
  );
  assertEquals((await run(new Request('http://local/x'))).status, 405);
  assertEquals((await run(post(raw))).status, 401);
  assertEquals((await run(post(raw, await sign(raw, NOW_S - 3600)))).status, 401);
  const huge = 'x'.repeat(300 * 1024);
  assertEquals((await run(post(huge, await sign(huge)))).status, 413);
  assertEquals(applied.length, 0);
});

Deno.test('a booking goes to Postgres as Calendly described it', async () => {
  const raw = delivery('invitee.created');
  const { applied, run } = webhook();
  const res = await run(post(raw, await sign(raw)));
  assertEquals([res.status, await res.json()], [200, { outcome: 'created' }]);
  assertEquals(applied, [
    {
      invitee_uri: `${API}/scheduled_events/EV1/invitees/IN1`,
      event_uri: `${API}/scheduled_events/EV1`,
      event_type_uri: ET,
      email: 'client@example.test',
      name: 'A Client',
      utm_content: 'client-id',
      status: 'active',
      rescheduled: false,
      old_invitee: null,
      new_invitee: null,
      start_time: '2027-01-13T10:00:00.000000Z',
      end_time: '2027-01-13T10:50:00.000000Z',
      join_url: 'https://zoom.example.test/j/1',
    },
  ]);
});

Deno.test('a reschedule’s cancellation carries the new booking', async () => {
  const raw = delivery('invitee.canceled', {
    rescheduled: true,
    new_invitee: `${API}/scheduled_events/EV2/invitees/IN2`,
    cancellation: { canceled_by: 'A Client', reason: null, canceler_type: 'invitee' },
  });
  const { applied, run } = webhook(() => Promise.resolve('superseded'));
  assertEquals(await (await run(post(raw, await sign(raw)))).json(), { outcome: 'superseded' });
  assertEquals(
    [applied[0]?.status, applied[0]?.rescheduled, applied[0]?.new_invitee],
    ['canceled', true, `${API}/scheduled_events/EV2/invitees/IN2`],
  );
});

Deno.test('other events and broken bodies are acknowledged without going further', async () => {
  const { applied, run } = webhook();
  for (const raw of [delivery('invitee_no_show.created'), delivery('event_type.updated'), '{not json']) {
    const res = await run(post(raw, await sign(raw)));
    assertEquals(res.status, 200);
  }
  assertEquals(applied.length, 0);
});

Deno.test(
  'when Postgres can’t be reached, 500 (Calendly sends it again), and nothing personal is logged',
  async () => {
    const raw = delivery('invitee.created');
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void logged.push(args.join(' '));
    try {
      for (const err of [
        new Error('apply 503'),
        new TypeError(`fetch failed for client@example.test ${API}`),
      ]) {
        const { run } = webhook(() => Promise.reject(err));
        assertEquals((await run(post(raw, await sign(raw)))).status, 500);
      }
    } finally {
      console.error = original;
    }
    assertEquals(logged, ['calendly-webhook: apply 503', 'calendly-webhook: TypeError']);
  },
);

Deno.test('a booking read from missing or odd fields is all nulls, never a throw', () => {
  const b = toBooking(null, 'nope');
  assertEquals(
    Object.values(b).filter((v) => v !== null && v !== false),
    [],
  );
  assertEquals(
    toBooking({ uri: 1, email: ['x'], rescheduled: 'true' }, { location: { join_url: 5 } }).rescheduled,
    false,
  );
  assertEquals(
    toBooking({ event: `${API}/scheduled_events/EV9` }, {}).event_uri,
    `${API}/scheduled_events/EV9`,
  );
});

Deno.test('booking links match as Calendly shows them', () => {
  assert(sameLink('https://calendly.com/coach/coaching', 'https://Calendly.com/Coach/Coaching/'));
  assert(!sameLink('https://calendly.com/coach/coaching', 'https://calendly.com/coach/discovery'));
  assert(!sameLink('not a link', 'not a link'));
});

/** A fake Calendly: answers by "METHOD url" (first match by prefix), recording each request. */
function fakeCalendly(routes: Record<string, (body?: unknown) => CalendlyResponse>) {
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const calendly = (method: string, url: string, body?: unknown) => {
    calls.push(`${method} ${url}`);
    if (body !== undefined) bodies.push(body);
    const key = Object.keys(routes).find((k) => `${method} ${url}`.startsWith(k));
    return Promise.resolve(
      key ? (routes[key] as (b?: unknown) => CalendlyResponse)(body) : { status: 404, body: null },
    );
  };
  return { calendly, calls, bodies };
}
const ok = (body: unknown): CalendlyResponse => ({ status: 200, body });
const page = (collection: unknown[], next: string | null = null) =>
  ok({ collection, pagination: { next_page_token: next } });
const me = () => ok({ resource: { uri: USER, current_organization: ORG } });
const event = (n: string, type = ET) => ({
  uri: `${API}/scheduled_events/EV${n}`,
  event_type: type,
  start_time: '2027-01-13T10:00:00Z',
  end_time: '2027-01-13T10:50:00Z',
  status: 'active',
  location: { type: 'zoom', join_url: `https://zoom.example.test/${n}` },
});
const invitee = (n: string) => ({
  uri: `${API}/scheduled_events/EV${n}/invitees/IN${n}`,
  email: `${n}@example.test`,
  status: 'active',
});

function syncDeps(
  routes: Record<string, (body?: unknown) => CalendlyResponse>,
  links = [{ booking_url: 'https://calendly.com/coach/coaching', event_type_uri: ET as string | null }],
  clockStep = 0,
) {
  const fake = fakeCalendly(routes);
  const set: string[] = [];
  const applied: Booking[] = [];
  let clock = Date.UTC(2027, 0, 11, 8, 11);
  const deps: SyncDeps = {
    calendly: fake.calendly,
    start: () => Promise.resolve(links),
    setEventType: (url, uri) => {
      set.push(`${url} ${uri}`);
      return Promise.resolve();
    },
    apply: (b) => {
      applied.push(b);
      return Promise.resolve('created');
    },
    now: () => (clock += clockStep),
  };
  return { deps, set, applied, ...fake };
}

const liveHook = () =>
  page([{ uri: `${API}/webhook_subscriptions/W1`, callback_url: HOOK, state: 'active' }]);

Deno.test(
  'the sync applies every booking of the coach’s event type in the next 60 days, and only those',
  async () => {
    const s = syncDeps({
      [`GET ${API}/users/me`]: me,
      [`GET ${API}/webhook_subscriptions`]: liveHook,
      [`GET ${API}/scheduled_events?`]: () =>
        page([
          event('1'),
          event('2', `${API}/event_types/DISCOVERY`),
          { ...event('3'), uri: 'https://evil.example.test/x' },
        ]),
      [`GET ${API}/scheduled_events/EV1/invitees`]: () => page([invitee('1')]),
    });
    const r = await syncCalendly(s.deps, { hookUrl: HOOK, signingKey: KEY });
    assertEquals([r.events, r.outcomes, r.hook, r.more], [1, { created: 1 }, 'ok', false]);
    assertEquals(
      s.applied.map((b) => [b.invitee_uri, b.event_type_uri, b.join_url]),
      [[`${API}/scheduled_events/EV1/invitees/IN1`, ET, 'https://zoom.example.test/1']],
    );
    const list = s.calls.find((c) => c.includes('/scheduled_events?')) ?? '';
    assert(list.includes(`user=${encodeURIComponent(USER)}`), list);
    assert(
      list.includes('min_start_time=2027-01-11T08:11:00.000Z&max_start_time=2027-03-12T08:11:00.000Z'),
      list,
    );
    assert(
      !s.calls.some((c) => c.includes('DISCOVERY') || c.includes('evil')),
      'nothing asked about other bookings',
    );
  },
);

Deno.test('the sync follows every page of a list', async () => {
  const s = syncDeps({
    [`GET ${API}/users/me`]: me,
    [`GET ${API}/webhook_subscriptions`]: liveHook,
    [`GET ${API}/scheduled_events?user`]: () => page([event('1')], 'NEXT'),
    [`GET ${API}/scheduled_events/EV1/invitees`]: () => page([invitee('1')]),
  });
  s.deps.calendly = (method, url, body) =>
    url.includes('page_token=NEXT')
      ? Promise.resolve(page([event('2')]))
      : fakeCalendly({
          [`GET ${API}/users/me`]: me,
          [`GET ${API}/webhook_subscriptions`]: liveHook,
          [`GET ${API}/scheduled_events?user`]: () => page([event('1')], 'NEXT'),
          [`GET ${API}/scheduled_events/EV`]: () => page([invitee(url.includes('EV2') ? '2' : '1')]),
        }).calendly(method, url, body);
  const r = await syncCalendly(s.deps, { hookUrl: HOOK, signingKey: KEY });
  assertEquals([r.events, r.outcomes], [2, { created: 2 }]);
});

Deno.test('the sync finds the event type behind a new link', async () => {
  const s = syncDeps(
    {
      [`GET ${API}/users/me`]: me,
      [`GET ${API}/event_types`]: () =>
        page([
          { uri: `${API}/event_types/DISCOVERY`, scheduling_url: 'https://calendly.com/coach/discovery' },
          { uri: ET, scheduling_url: 'https://calendly.com/Coach/Coaching/' },
        ]),
      [`GET ${API}/webhook_subscriptions`]: liveHook,
      [`GET ${API}/scheduled_events?`]: () => page([event('1')]),
      [`GET ${API}/scheduled_events/EV1/invitees`]: () => page([invitee('1')]),
    },
    [{ booking_url: 'https://calendly.com/coach/coaching', event_type_uri: null }],
  );
  const r = await syncCalendly(s.deps, { hookUrl: HOOK, signingKey: KEY });
  assertEquals(s.set, [`https://calendly.com/coach/coaching ${ET}`]);
  assertEquals([r.linked, r.outcomes], [1, { created: 1 }], 'and syncs its bookings in the same run');
});

Deno.test('no subscription, or a disabled one: it is (re)made with our signing key', async () => {
  for (const existing of [
    [],
    [{ uri: `${API}/webhook_subscriptions/W0`, callback_url: HOOK, state: 'disabled' }],
  ]) {
    const s = syncDeps({
      [`GET ${API}/users/me`]: me,
      [`GET ${API}/webhook_subscriptions`]: () =>
        page([
          ...existing,
          {
            uri: `${API}/webhook_subscriptions/W9`,
            callback_url: 'https://other.example.test/',
            state: 'active',
          },
        ]),
      [`DELETE ${API}/webhook_subscriptions/W0`]: () => ({ status: 204, body: null }),
      [`POST ${API}/webhook_subscriptions`]: () => ({ status: 201, body: { resource: {} } }),
      [`GET ${API}/scheduled_events?`]: () => page([]),
    });
    const r = await syncCalendly(s.deps, { hookUrl: HOOK, signingKey: KEY });
    assertEquals(r.hook, 'created');
    assertEquals(s.calls.includes(`DELETE ${API}/webhook_subscriptions/W0`), existing.length > 0);
    assert(
      !s.calls.some((c) => c.includes('W9') && !c.startsWith('GET')),
      'another app’s subscription is left alone',
    );
    assertEquals(s.bodies, [
      {
        url: HOOK,
        events: ['invitee.created', 'invitee.canceled'],
        organization: ORG,
        user: USER,
        scope: 'user',
        signing_key: KEY,
      },
    ]);
  }
});

Deno.test('the sync stops at its request budget or a rate limit, saying there is more', async () => {
  const many = Array.from({ length: 80 }, (_, i) => event(String(i)));
  const s = syncDeps({
    [`GET ${API}/users/me`]: me,
    [`GET ${API}/webhook_subscriptions`]: liveHook,
    [`GET ${API}/scheduled_events?`]: () => page(many),
    [`GET ${API}/scheduled_events/EV`]: () => page([invitee('x')]),
  });
  const r = await syncCalendly(s.deps, { hookUrl: HOOK, signingKey: KEY });
  assertEquals([r.requests, r.more], [MAX_REQUESTS, true]);
  assertEquals(s.calls.length, MAX_REQUESTS);
  const limited = syncDeps({ [`GET ${API}/users/me`]: () => ({ status: 429, body: null }) });
  assertEquals((await syncCalendly(limited.deps, { hookUrl: HOOK, signingKey: KEY })).more, true);
});

Deno.test('a Calendly error fails the run, logged by status only', async () => {
  const s = syncDeps({ [`GET ${API}/users/me`]: () => ({ status: 401, body: { message: 'token' } }) });
  await assertRejects(() => syncCalendly(s.deps, { hookUrl: HOOK, signingKey: KEY }), Error, 'calendly 401');
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(args.join(' '));
  try {
    const req = new Request('http://local/sync-calendly', {
      method: 'POST',
      headers: { 'x-cron-secret': SECRET },
    });
    assertEquals(
      (await handleSync(req, { secret: SECRET, deps: s.deps, hookUrl: HOOK, signingKey: KEY })).status,
      500,
    );
  } finally {
    console.error = original;
  }
  assertEquals(logged, ['sync-calendly: calendly 401']);
});

Deno.test(
  'the sync’s handler: not configured, wrong method, wrong secret, then a run in counts',
  async () => {
    const s = syncDeps({
      [`GET ${API}/users/me`]: me,
      [`GET ${API}/webhook_subscriptions`]: liveHook,
      [`GET ${API}/scheduled_events?`]: () => page([event('1')]),
      [`GET ${API}/scheduled_events/EV1/invitees`]: () => page([invitee('1')]),
    });
    const req = (secret?: string, method = 'POST') =>
      new Request('http://local/sync-calendly', {
        method,
        headers: secret === undefined ? {} : { 'x-cron-secret': secret },
      });
    const opts = { secret: SECRET, deps: s.deps, hookUrl: HOOK, signingKey: KEY };
    assertEquals((await handleSync(req(SECRET), { ...opts, deps: null })).status, 503);
    assertEquals((await handleSync(req(SECRET), { ...opts, secret: 'short' })).status, 503);
    assertEquals((await handleSync(req(SECRET, 'GET'), opts)).status, 405);
    assertEquals((await handleSync(req(), opts)).status, 401);
    assertEquals((await handleSync(req(SECRET.slice(1)), opts)).status, 401);
    const logged: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => void logged.push(args.join(' '));
    let res: Response;
    try {
      res = await handleSync(req(SECRET), opts);
    } finally {
      console.log = original;
    }
    assertEquals(res.status, 200);
    assertEquals((await res.json()).outcomes, { created: 1 });
    assertEquals(logged, ['sync-calendly: 4 requests, 1 events, linked 0, hook ok, created 1']);
  },
);
