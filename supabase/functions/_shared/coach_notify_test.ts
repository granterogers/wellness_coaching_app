import { assert, assertEquals, assertFalse, assertStringIncludes } from 'jsr:@std/assert@1';
import type { OutgoingEmail } from './invite.ts';
import {
  alertEmail,
  BATCH,
  BUDGET_MS,
  type Claimed,
  coachAppUrl,
  type CoachDeps,
  codeEmail,
  digestEmail,
  DOWNLOADS_LIMIT_BYTES,
  downloadsLine,
  handleCoachNotify,
  type HandlerOptions,
  HARD_LIMIT_MS,
  longDate,
  parseClaimed,
  parseClient,
  relativeDay,
  type Rpc,
  sendQueued,
  testEmail,
  timeout,
} from './coach_notify.ts';

const SECRET = 'a-shared-secret-of-at-least-thirty-two-characters';
const APP = 'https://app.example.test/';
const COACH = '00000000-0000-4000-8000-0000000000c0';
// Thursday 14 January 2027, 07:31 GMT.
const NOW = Date.parse('2027-01-14T07:31:00Z');
const TODAY = '2027-01-14';

/** 28 days ending today, as coach_client_summary returns them. */
function days(
  today: string,
  edit: Record<number, Partial<{ due: number; done: number; rest: boolean }>> = {},
) {
  const end = Date.parse(`${today}T12:00:00Z`);
  return Array.from({ length: 28 }, (_, i) => {
    const day = new Date(end - (27 - i) * 86_400_000).toISOString().slice(0, 10);
    return { day, due: 3, done: 3, rest: false, mood_sum: 0, mood_count: 0, ...edit[27 - i] };
  });
}

const client = (extra: Record<string, unknown> = {}) => ({
  full_name: 'Ana Hughes',
  timezone: 'Europe/London',
  status: 'active',
  invited_at: '2026-11-10T15:30:00+00:00',
  started_on: '2026-11-17',
  today: TODAY,
  programme_id: 'p1',
  programme_starts_on: '2026-11-17',
  programme_ends_on: '2027-02-15',
  health_consent: true,
  sees_logs: true,
  last_active_at: '2027-01-13T19:00:00+00:00',
  days: days(TODAY, { 1: { due: 3, done: 2 } }),
  unheard_voice_notes: 0,
  health_updated: false,
  member_since: null,
  setup_done: true,
  sessions_today: [],
  ...extra,
});

const claimed = (extra: Partial<Claimed> = {}): Claimed => ({
  id: 1,
  kind: 'digest',
  coach_id: COACH,
  address: 'coach@example.test',
  locale: 'en',
  timezone: 'Europe/London',
  full_name: 'Grant Rogers',
  local_date: TODAY,
  payload: { clients: [client()], events: [] },
  ...extra,
});

Deno.test('parseClient keeps a well-formed row and refuses a broken one', () => {
  assert(parseClient(client()) !== null);
  assertEquals(parseClient(client({ days: [{ day: 'x' }] })), null);
  assertEquals(parseClient(client({ status: 'gone' })), null);
  assertEquals(parseClient(client({ sessions_today: [1] })), null);
  assertEquals(parseClient(null), null);
});

Deno.test('parseClaimed counts the rows it cannot read', () => {
  const r = parseClaimed([claimed(), { id: 'x' }, claimed({ kind: 'nope' as 'digest' })]);
  assertEquals(r.rows.length, 1);
  assertEquals(r.unreadable, 2);
  assertEquals(parseClaimed([{ ...claimed(), locale: 'fr' }]).rows[0]?.locale, 'en');
});

Deno.test('relative days and long dates in both languages', () => {
  assertEquals(relativeDay(TODAY, TODAY, 'en'), 'today');
  assertEquals(relativeDay('2027-01-13', TODAY, 'en'), 'yesterday');
  assertEquals(relativeDay('2027-01-10', TODAY, 'en'), '4 days ago');
  assertEquals(relativeDay('2027-01-10', TODAY, 'es'), 'hace 4 días');
  assertEquals(relativeDay('2027-01-13', TODAY, 'es'), 'ayer');
  assertEquals(longDate(TODAY, 'en'), 'Thursday 14 January');
  assertEquals(longDate(TODAY, 'es'), 'jueves 14 de enero');
});

Deno.test('the summary: yesterday, last active, flags, notes, sessions; first names only', () => {
  const email = digestEmail(
    claimed({
      payload: {
        clients: [
          client(),
          client({
            full_name: 'Lucía Martín',
            unheard_voice_notes: 2,
            sessions_today: ['2027-01-14T10:00:00+00:00', '2027-01-14T15:30:00+00:00'],
            days: days(TODAY, { 1: { rest: true, done: 0 } }),
            last_active_at: '2027-01-14T07:00:00+00:00',
          }),
          // Quiet for three days with a live programme: the roster's "No activity".
          client({ full_name: 'Nuno Lopes', last_active_at: '2027-01-11T09:00:00+00:00' }),
          client({ full_name: 'Mei Chen', sees_logs: false, health_consent: false, last_active_at: null }),
          client({ full_name: 'Tomás Ortega', status: 'paused' }),
          client({ full_name: 'Dan Setup', setup_done: false, started_on: '2027-01-12' }),
          client({
            full_name: 'Sam Invited',
            status: 'invited',
            started_on: null,
            invited_at: '2027-01-10T09:00:00+00:00',
            sees_logs: false,
            days: [],
          }),
        ],
        events: [{ kind: 'first_signin', full_name: 'Dan Setup', occurred_at: '2027-01-12T09:14:00+00:00' }],
      },
    }),
    NOW,
    APP,
  );
  assert(email);
  assertEquals(email.to, 'coach@example.test');
  assertEquals(email.subject, 'Your daily summary, Thursday 14 January');
  assertEquals(email.idempotencyKey, `coach-digest/${COACH}/${TODAY}`);
  const t = email.text;
  assertStringIncludes(t, 'Hi Grant,');
  assertStringIncludes(t, 'Dan signed in for the first time (09:14).');
  assertStringIncludes(t, '- Ana: yesterday 2 of 3 done · last active yesterday');
  assertStringIncludes(t, '- Lucía: yesterday a rest day · last active today · ');
  assertStringIncludes(t, '2 notes to hear · sessions today at 10:00 and 15:30');
  assertStringIncludes(t, 'Nuno: yesterday 2 of 3 done · last active 3 days ago · needs a look: no activity');
  // Consent withdrawn: her name only, nothing about her practice or her consent.
  assertStringIncludes(t, '\n- Mei\n');
  assertStringIncludes(t, 'Tomás (paused): yesterday 2 of 3 done');
  assertStringIncludes(t, 'Signed in, setup not finished\n- Dan: signed in 2 days ago');
  assertStringIncludes(t, 'Not signed in yet\n- Sam: invited 4 days ago');
  // Lucía (a note waiting), Nuno and Sam (invite older than 3 days); Mei's consent isn't counted.
  assertStringIncludes(t, '3 clients need a look.');
  assertStringIncludes(t, 'How each client is feeling, and anything else they share, is in the app.');
  assertStringIncludes(t, 'Open your clients: https://app.example.test/coach');
  assertStringIncludes(t, 'Change these emails: https://app.example.test/coach/notifications');
  // The most urgent first: Lucía (note), then Nuno (no activity), then the rest by name.
  assert(t.indexOf('- Lucía') < t.indexOf('- Nuno') && t.indexOf('- Nuno') < t.indexOf('- Ana'));
  assert(t.indexOf('- Ana') < t.indexOf('- Mei'));
  // First names only, never surnames.
  for (const surname of ['Hughes', 'Martín', 'Lopes', 'Chen', 'Ortega']) {
    assertFalse(t.includes(surname), surname);
  }
  assertFalse(email.html.includes('Hughes'));
  assertStringIncludes(email.html, '<strong>Ana</strong>');
});

Deno.test('the summary never mentions mood, health answers or consent, and never counts them', () => {
  const low = days(TODAY);
  for (const d of low) Object.assign(d, { mood_sum: 5, mood_count: 1 });
  for (const d of low.slice(-7)) Object.assign(d, { mood_sum: 1, mood_count: 1 });
  const clients = [
    client({ days: low }), // mood dropping on the roster
    client({ full_name: 'Bo Health', health_updated: true }), // health info updated
    client({ full_name: 'Cy Consent', sees_logs: false, health_consent: false, last_active_at: null }),
  ];
  for (const locale of ['en', 'es'] as const) {
    const email = digestEmail(claimed({ locale, payload: { clients, events: [] } }), NOW, APP);
    assert(email);
    for (const body of [email.text, email.html]) {
      assertFalse(
        /mood|ánimo|animo|health info|health-data|datos de salud|consent|out of 5/i.test(body),
        `${locale}: ${body}`,
      );
    }
    // Three clients, none counted: their only roster flags are the ones an email leaves out.
    assertStringIncludes(
      email.text,
      locale === 'en' ? 'Nobody needs a look today.' : 'Hoy nadie necesita atención.',
    );
  }
});

Deno.test('the summary in Spanish', () => {
  const email = digestEmail(claimed({ locale: 'es' }), NOW, APP);
  assert(email);
  assertEquals(email.subject, 'Tu resumen diario, jueves 14 de enero');
  assertStringIncludes(email.text, 'Hola, Grant:');
  assertStringIncludes(email.text, '- Ana: ayer 2 de 3 hechas · última actividad ayer');
  assertStringIncludes(email.text, 'Hoy nadie necesita atención.');
  assertStringIncludes(email.html, '<html lang="es">');
});

Deno.test('no summary without clients; names are escaped in HTML', () => {
  assertEquals(digestEmail(claimed({ payload: { clients: [], events: [] } }), NOW, APP), null);
  const email = digestEmail(
    claimed({ payload: { clients: [client({ full_name: '<b>Eve</b> X' })], events: [] } }),
    NOW,
    APP,
  );
  assert(email);
  assertFalse(email.html.includes('<b>Eve'));
  assertStringIncludes(email.html, '&lt;b&gt;Eve&lt;/b&gt;');
});

Deno.test('an alert: one event names the client in the subject; several are counted', () => {
  const one = alertEmail(
    claimed({
      kind: 'alert',
      payload: {
        events: [{ id: 7, kind: 'setup_done', full_name: 'Ana Hughes', occurred_at: '2027-01-14T07:20:00Z' }],
      },
    }),
    APP,
  );
  assert(one);
  assertEquals(one.subject, 'Ana finished setting up');
  assertStringIncludes(one.text, '- Ana finished setting up (07:20).');
  assertEquals(one.idempotencyKey, `coach-alert/${COACH}/7-7`);
  const two = alertEmail(
    claimed({
      kind: 'alert',
      locale: 'es',
      payload: {
        events: [
          { id: 8, kind: 'first_signin', full_name: 'Ana Hughes', occurred_at: '2027-01-14T07:20:00Z' },
          { id: 9, kind: 'first_signin', full_name: 'Ben Ng', occurred_at: '2027-01-14T07:25:00Z' },
        ],
      },
    }),
    APP,
  );
  assert(two);
  assertEquals(two.subject, '2 novedades de tus clientes');
  assertStringIncludes(two.text, 'Ben ha entrado por primera vez (07:25).');
  assertEquals(two.idempotencyKey, `coach-alert/${COACH}/8-9`);
  assertEquals(alertEmail(claimed({ kind: 'alert', payload: { events: [] } }), APP), null);
});

Deno.test('the code email and the test email', () => {
  const code = codeEmail({
    coachId: COACH,
    to: 'other@example.test',
    code: '012345',
    expiresAt: '2027-01-14T07:46:00Z',
    locale: 'en',
  });
  assertEquals(code.subject, '012345 is your confirmation code');
  assertStringIncludes(code.text, '012345');
  assertStringIncludes(code.text, 'It works for 15 minutes.');
  assertEquals(code.idempotencyKey, `coach-code/${COACH}/${Date.parse('2027-01-14T07:46:00Z')}`);
  const test = testEmail({
    coachId: COACH,
    to: 'coach@example.test',
    name: 'Grant Rogers',
    locale: 'es',
    day: TODAY,
    count: 2,
    appUrl: APP,
  });
  assertEquals(test.subject, 'Una prueba desde tu área de coach');
  assertEquals(test.idempotencyKey, `coach-test/${COACH}/${TODAY}/2`);
});

Deno.test('sendQueued sends each claimed email once, batch by batch', async () => {
  const batches: unknown[][] = [[claimed(), claimed({ id: 2, kind: 'alert', payload: { events: [] } })], []];
  const sent: OutgoingEmail[] = [];
  let claims = 0;
  const r = await sendQueued(
    {
      claim: (max) => {
        assertEquals(max, BATCH);
        return Promise.resolve(batches[claims++] ?? []);
      },
      sendEmail: (e) => {
        sent.push(e);
        return Promise.resolve(true);
      },
      now: () => NOW,
    },
    APP,
  );
  assertEquals(r, { claimed: 2, sent: 1, failed: 0, skipped: 1, more: false });
  assertEquals(sent.length, 1);
});

Deno.test('sendQueued counts failures and stops at its budget', async () => {
  let t = NOW;
  const r = await sendQueued(
    {
      claim: () => Promise.resolve([claimed()]),
      sendEmail: () => {
        t += BUDGET_MS;
        return Promise.resolve(false);
      },
      now: () => t,
    },
    APP,
  );
  assertEquals(r.failed, 1);
  assert(r.more);
  // Past the hard limit, nothing more is sent.
  let calls = 0;
  const late = await sendQueued(
    {
      claim: () => Promise.resolve(calls++ === 0 ? [claimed()] : []),
      sendEmail: () => Promise.reject(new Error('never')),
      now: (() => {
        let n = 0;
        return () => (n++ === 0 ? NOW : NOW + HARD_LIMIT_MS);
      })(),
    },
    APP,
  );
  assertEquals(late.sent, 0);
  assertEquals(late.failed, 1);
});

// ---------------------------------------------------------------------------------------------
// The handler
// ---------------------------------------------------------------------------------------------

const ok = <T>(data: T): Promise<Rpc<T>> => Promise.resolve({ ok: true, data });
const fail = (status: number, code: string): Promise<Rpc<unknown>> =>
  Promise.resolve({ ok: false, status, code });

function coachDeps(over: Partial<CoachDeps> = {}, sent: OutgoingEmail[] = []): CoachDeps {
  return {
    requestCode: () => ok([{ result: 'code', coach_id: COACH, locale: 'en' }]),
    issueCode: () =>
      ok([{ code: '654321', address: 'other@example.test', expires_at: '2027-01-14T07:46:00Z' }]),
    testTarget: () =>
      ok([
        {
          result: 'ok',
          coach_id: COACH,
          address: 'coach@example.test',
          locale: 'en',
          full_name: 'Grant',
          sent_today: 1,
        },
      ]),
    sendEmail: (e) => {
      sent.push(e);
      return Promise.resolve(true);
    },
    now: () => NOW,
    ...over,
  };
}

const options = (over: Partial<HandlerOptions> = {}): HandlerOptions => ({
  secret: SECRET,
  appUrl: APP,
  allowedOrigins: ['https://app.example.test'],
  run: { claim: () => Promise.resolve([]), sendEmail: () => Promise.resolve(true), now: () => NOW },
  coach: () => coachDeps(),
  ...over,
});

const browser = (body: unknown, auth = 'Bearer a.b.c') =>
  new Request('https://fn.example.test/', {
    method: 'POST',
    headers: { authorization: auth, origin: 'https://app.example.test', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

Deno.test('the handler: a stranger is refused; the cron secret runs the queue', async () => {
  const none = await handleCoachNotify(
    new Request('https://fn.example.test/', { method: 'POST' }),
    options(),
  );
  assertEquals(none.status, 401);
  const wrong = await handleCoachNotify(
    new Request('https://fn.example.test/', { method: 'POST', headers: { 'x-cron-secret': 'x'.repeat(40) } }),
    options(),
  );
  assertEquals(wrong.status, 401);
  const unset = await handleCoachNotify(
    new Request('https://fn.example.test/', { method: 'POST', headers: { 'x-cron-secret': SECRET } }),
    options({ secret: '' }),
  );
  assertEquals(unset.status, 503);
  const run = await handleCoachNotify(
    new Request('https://fn.example.test/', { method: 'POST', headers: { 'x-cron-secret': SECRET } }),
    options(),
  );
  assertEquals(run.status, 200);
  assertEquals((await run.json()).claimed, 0);
  const broken = await handleCoachNotify(
    new Request('https://fn.example.test/', { method: 'POST', headers: { 'x-cron-secret': SECRET } }),
    options({
      run: {
        claim: () => Promise.reject(new Error('claim 500')),
        sendEmail: () => Promise.resolve(true),
        now: () => NOW,
      },
    }),
  );
  assertEquals(broken.status, 500);
});

Deno.test('the handler answers the app’s preflight', async () => {
  const res = await handleCoachNotify(
    new Request('https://fn.example.test/', {
      method: 'OPTIONS',
      headers: { origin: 'https://app.example.test' },
    }),
    options(),
  );
  assertEquals(res.status, 204);
  assertEquals(res.headers.get('access-control-allow-origin'), 'https://app.example.test');
  assertStringIncludes(res.headers.get('access-control-allow-headers') ?? '', 'authorization');
});

Deno.test('a code: Postgres decides, the code goes only to the address asked for', async () => {
  const sent: OutgoingEmail[] = [];
  const res = await handleCoachNotify(
    browser({ action: 'code', address: ' Other@Example.test ' }),
    options({ coach: () => coachDeps({}, sent) }),
  );
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { result: 'sent' });
  assertEquals(sent.length, 1);
  assertEquals(sent[0]?.to, 'other@example.test');
  assertStringIncludes(sent[0]?.text ?? '', '654321');
  // The code never comes back to the browser.
  const again = await handleCoachNotify(browser({ action: 'code', address: 'o@example.test' }), options());
  assertFalse((await again.text()).includes('654321'));
});

Deno.test('a code: the address already confirmed needs none; refusals map to their answers', async () => {
  const cases: [Partial<CoachDeps>, number, unknown][] = [
    [{ requestCode: () => ok([{ result: 'confirmed', coach_id: COACH }]) }, 200, { result: 'confirmed' }],
    [{ requestCode: () => ok([{ result: 'too_many', coach_id: COACH }]) }, 429, { error: 'too_many' }],
    [{ requestCode: () => fail(403, '42501') }, 403, { error: 'not_allowed' }],
    [{ requestCode: () => fail(400, '22023') }, 400, { error: 'invalid_address' }],
    [{ requestCode: () => fail(401, 'PGRST301') }, 401, { error: 'unauthorised' }],
    [{ issueCode: () => ok([]) }, 409, { error: 'try_again' }],
    [{ issueCode: () => fail(500, 'XX000') }, 502, { error: 'try_again' }],
    [{ sendEmail: () => Promise.resolve(false) }, 502, { error: 'not_sent' }],
  ];
  for (const [over, status, body] of cases) {
    const sent: OutgoingEmail[] = [];
    const res = await handleCoachNotify(
      browser({ action: 'code', address: 'other@example.test' }),
      options({ coach: () => coachDeps(over, sent) }),
    );
    assertEquals(res.status, status, JSON.stringify(body));
    assertEquals(await res.json(), body);
  }
  const blank = await handleCoachNotify(browser({ action: 'code', address: '  ' }), options());
  assertEquals(blank.status, 400);
  const odd = await handleCoachNotify(browser({ action: 'other' }), options());
  assertEquals(odd.status, 400);
  const noBearer = await handleCoachNotify(browser({ action: 'test' }, 'Basic abc'), options());
  assertEquals(noBearer.status, 401);
});

Deno.test('a test email goes to the confirmed address, or says why not', async () => {
  const sent: OutgoingEmail[] = [];
  const res = await handleCoachNotify(
    browser({ action: 'test' }),
    options({ coach: () => coachDeps({}, sent) }),
  );
  assertEquals(res.status, 200);
  assertEquals(sent[0]?.to, 'coach@example.test');
  const noAddress = await handleCoachNotify(
    browser({ action: 'test' }),
    options({
      coach: () => coachDeps({ testTarget: () => ok([{ result: 'no_address', coach_id: COACH }]) }),
    }),
  );
  assertEquals(noAddress.status, 409);
  const many = await handleCoachNotify(
    browser({ action: 'test' }),
    options({ coach: () => coachDeps({ testTarget: () => ok([{ result: 'too_many', coach_id: COACH }]) }) }),
  );
  assertEquals(many.status, 429);
});

Deno.test('the app’s address: https, or the local preview on a local stack only', () => {
  assertEquals(coachAppUrl(undefined, false), 'https://app.grantrogerswellness.com');
  assertEquals(coachAppUrl('https://app.example.test/', false), 'https://app.example.test');
  assertEquals(coachAppUrl('http://localhost:4173', false), null);
  assertEquals(coachAppUrl('http://localhost:4173', true), 'http://localhost:4173');
  assertEquals(coachAppUrl('http://evil.example.test', true), null);
  assertEquals(coachAppUrl('https://u:p@app.example.test', false), null);
  assertEquals(coachAppUrl('not a url', false), null);
});

Deno.test('timeout rejects a slow send', async () => {
  let failed = false;
  await timeout(new Promise(() => {}), 5).catch(() => {
    failed = true;
  });
  assert(failed);
  assertEquals(await timeout(Promise.resolve(3), 50), 3);
});

Deno.test(
  'the summary says so once downloads pass about 80% of the free plan’s 5 GB, in either language',
  () => {
    const GB = 1024 ** 3;
    const below = digestEmail(
      claimed({ payload: { clients: [client()], events: [], downloads_month: 3.9 * GB } }),
      NOW,
      APP,
    );
    assert(below);
    assertFalse(below.text.includes('Downloads'));
    assertFalse(below.text.includes('/coach/usage'));
    const near = digestEmail(
      claimed({ payload: { clients: [client()], events: [], downloads_month: 4.2 * GB } }),
      NOW,
      APP,
    );
    assert(near);
    assertStringIncludes(
      near.text,
      'Downloads this month are about 4.2 GB of the 5 GB the free plan includes. Usage in your coach area has the details.',
    );
    assertStringIncludes(near.text, 'See usage: https://app.example.test/coach/usage');
    assertStringIncludes(near.html, 'href="https://app.example.test/coach/usage"');
    const es = digestEmail(
      claimed({ locale: 'es', payload: { clients: [client()], events: [], downloads_month: 6 * GB } }),
      NOW,
      APP,
    );
    assert(es);
    assertStringIncludes(
      es.text,
      'Las descargas de este mes van por unos 6 GB de los 5 GB que incluye el plan gratuito.',
    );
    // An email from before the estimate, or a figure that isn't one, says nothing.
    assertFalse(digestEmail(claimed(), NOW, APP)?.text.includes('Downloads'));
    assertEquals(downloadsLine('5000000000', 'en'), null);
    assertEquals(downloadsLine(Number.NaN, 'en'), null);
    assertEquals(downloadsLine(DOWNLOADS_LIMIT_BYTES * 0.8 - 1, 'en'), null);
    assert(downloadsLine(DOWNLOADS_LIMIT_BYTES * 0.8, 'en'));
  },
);

Deno.test('an alert for a message names who wrote, never what they wrote', () => {
  const one = alertEmail(
    claimed({
      kind: 'alert',
      payload: {
        events: [{ id: 11, kind: 'message', full_name: 'Ana Hughes', occurred_at: '2027-01-14T07:22:00Z' }],
      },
    }),
    APP,
  );
  assert(one);
  assertEquals(one.subject, 'Ana sent you a message');
  assertStringIncludes(one.text, '- Ana sent you a message (07:22).');
  const es = alertEmail(
    claimed({
      kind: 'alert',
      locale: 'es',
      payload: {
        events: [
          { id: 12, kind: 'message', full_name: 'Ana Hughes', occurred_at: '2027-01-14T07:22:00Z' },
          { id: 13, kind: 'setup_done', full_name: 'Ben Ng', occurred_at: '2027-01-14T07:25:00Z' },
        ],
      },
    }),
    APP,
  );
  assert(es);
  assertEquals(es.subject, '2 novedades de tus clientes');
  assertStringIncludes(es.text, 'Ana te ha enviado un mensaje (07:22).');
  const alone = alertEmail(
    claimed({
      kind: 'alert',
      locale: 'es',
      payload: {
        events: [{ id: 14, kind: 'message', full_name: 'Ana Hughes', occurred_at: '2027-01-14T07:22:00Z' }],
      },
    }),
    APP,
  );
  assertEquals(alone?.subject, 'Ana te ha enviado un mensaje');
});

Deno.test('the summary counts unread messages (and flags them), in both languages', () => {
  const en = digestEmail(
    claimed({ payload: { clients: [client({ unread_messages: 2 })], events: [] } }),
    NOW,
    APP,
  );
  assert(en);
  assertStringIncludes(en.text, '2 unread messages');
  assertStringIncludes(en.text, '1 client needs a look.');
  const one = digestEmail(
    claimed({ payload: { clients: [client({ unread_messages: 1 })], events: [] } }),
    NOW,
    APP,
  );
  assertStringIncludes(one?.text ?? '', '1 unread message');
  const es = digestEmail(
    claimed({ locale: 'es', payload: { clients: [client({ unread_messages: 3 })], events: [] } }),
    NOW,
    APP,
  );
  assertStringIncludes(es?.text ?? '', '3 mensajes sin leer');
  const none = digestEmail(
    claimed({ payload: { clients: [client({ unread_messages: 0 })], events: [] } }),
    NOW,
    APP,
  );
  assertFalse((none?.text ?? '').includes('unread'));
  assert(parseClient(client({ unread_messages: 'two' })) === null, 'a count that isn’t one is refused');
});
