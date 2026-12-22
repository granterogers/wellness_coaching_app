import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import type { OutgoingEmail } from './invite.ts';
import type { Device } from './send_reminders.ts';
import {
  BATCH,
  BUDGET_MS,
  handleSessionReminders,
  type SessionDeps,
  type SessionDue,
  sendSessionReminders,
  sessionEmail,
  sessionPayload,
  when,
} from './session_reminders.ts';
import { MAX_PLAINTEXT_BYTES } from './webpush.ts';

const SECRET = 'a-shared-secret-of-at-least-thirty-two-characters';
const APP = 'https://app.example.test/';
// Tuesday 9 February 2027, 10:07 GMT; the session is on Wednesday the 10th at 10:00 GMT.
const NOW = Date.parse('2027-02-09T10:07:00Z');
const START = '2027-02-10T10:00:00+00:00';

const device = (id: string): Device => ({
  id,
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  p256dh: 'B' + 'A'.repeat(86),
  auth: 'A'.repeat(22),
});
const due = (extra: Partial<SessionDue> = {}): SessionDue => ({
  user_id: '00000000-0000-4000-8000-000000000101',
  kind: 'session_24h',
  session_id: '00000000-0000-4000-8000-0000000001aa',
  role: 'client',
  locale: 'en',
  timezone: 'Europe/London',
  starts_at: START,
  meeting_url: null,
  name: 'Ana Example',
  with_name: 'Sam Coach',
  email: 'ana@example.test',
  devices: [device('d1')],
  ...extra,
});

function fakeDeps(
  batches: SessionDue[][],
  opts: { push?: number; email?: boolean; clock?: () => number } = {},
) {
  const calls = {
    claims: 0,
    pushes: [] as string[],
    emails: [] as OutgoingEmail[],
    forgot: [] as string[],
    noted: [] as string[],
  };
  const deps: SessionDeps = {
    claim: () => Promise.resolve(batches[calls.claims++] ?? []),
    send: (d, payload) => {
      calls.pushes.push(`${d.id} ${payload}`);
      const status = opts.push ?? 201;
      return Promise.resolve({ ok: status < 300, gone: status === 404 || status === 410 });
    },
    sendEmail: (e) => {
      calls.emails.push(e);
      return Promise.resolve(opts.email ?? true);
    },
    forget: (ids) => {
      calls.forgot.push(...ids);
      return Promise.resolve();
    },
    noteSuccess: (ids) => {
      calls.noted.push(...ids);
      return Promise.resolve();
    },
    now: opts.clock ?? (() => NOW),
  };
  return { deps, calls };
}

Deno.test('when: tomorrow or today in the person’s zone and language, the date otherwise', () => {
  assertEquals(when(START, NOW, 'Europe/London', 'en'), { day: 'tomorrow', time: '10:00', zone: 'GMT' });
  assertEquals(when(START, NOW, 'Europe/Madrid', 'es'), { day: 'mañana', time: '11:00', zone: 'CET' });
  assertEquals(when(START, Date.parse('2027-02-10T09:00:00Z'), 'Europe/London', 'en').day, 'today');
  assertEquals(when(START, Date.parse('2027-02-10T09:00:00Z'), 'Europe/Madrid', 'es').day, 'hoy');
  // A session at 00:30 on Wednesday in Madrid, reminded at 23:37 on Monday London time: in Madrid
  // that's 00:37 on Tuesday, so the session is tomorrow there.
  assertEquals(
    when('2027-02-09T23:30:00Z', Date.parse('2027-02-08T23:37:00Z'), 'Europe/Madrid', 'es').day,
    'mañana',
  );
  // Two days ahead (only across a clock change in practice): the weekday and date.
  assertEquals(
    when(START, Date.parse('2027-02-08T10:00:00Z'), 'Europe/London', 'en').day,
    'on Wednesday 10 February',
  );
  assertEquals(
    when(START, Date.parse('2027-02-08T10:00:00Z'), 'Europe/Madrid', 'es').day,
    'el miércoles 10 de febrero',
  );
  // Summer time.
  assertEquals(
    when('2027-06-10T09:00:00Z', Date.parse('2027-06-09T09:00:00Z'), 'Europe/London', 'en').zone,
    'BST',
  );
});

Deno.test('the client’s push: in their language, with the coach’s first name, opening Sessions', () => {
  const en = JSON.parse(sessionPayload(due(), NOW, APP));
  assertEquals(en.title, 'Your session');
  assertEquals(en.body, 'Tomorrow at 10:00, with Sam.');
  assertEquals(en.url, 'https://app.example.test/sessions');
  assertEquals(en.notification.tag, 'session-00000000-0000-4000-8000-0000000001aa');
  assertEquals(en.notification.lang, 'en');
  assert(!('badge' in en), 'leaves the badge alone');
  const soon = JSON.parse(
    sessionPayload(due({ kind: 'session_1h' }), Date.parse('2027-02-10T09:07:00Z'), APP),
  );
  assertEquals(soon.body, 'In about an hour, at 10:00, with Sam.');
  const es = JSON.parse(sessionPayload(due({ locale: 'es', timezone: 'Europe/Madrid' }), NOW, APP));
  assertEquals(es.title, 'Tu sesión');
  assertEquals(es.body, 'Mañana a las 11:00, con Sam.');
  assertEquals(es.notification.lang, 'es');
  const esSoon = JSON.parse(
    sessionPayload(due({ kind: 'session_1h', locale: 'es' }), Date.parse('2027-02-10T09:07:00Z'), APP),
  );
  assertEquals(esSoon.body, 'Dentro de una hora, a las 10:00, con Sam.');
});

Deno.test(
  'the coach’s push names the client and opens the roster; the same tag, so the hour’s replaces the day’s',
  () => {
    const coach = due({ role: 'coach', name: 'Sam Coach', with_name: 'Ana Example', email: null });
    const day = JSON.parse(sessionPayload(coach, NOW, APP));
    assertEquals(day.title, 'Session with Ana Example');
    assertEquals(day.body, 'Tomorrow at 10:00.');
    assertEquals(day.url, 'https://app.example.test/coach');
    const hour = JSON.parse(
      sessionPayload({ ...coach, kind: 'session_1h' }, Date.parse('2027-02-10T09:07:00Z'), APP),
    );
    assertEquals(hour.body, 'In about an hour, at 10:00.');
    assertEquals(hour.notification.tag, day.notification.tag);
    assertEquals(
      JSON.parse(sessionPayload({ ...coach, locale: 'es' }, NOW, APP)).title,
      'Sesión con Ana Example',
    );
  },
);

Deno.test('a long name still fits the push size limit, or fails cleanly', () => {
  const long = sessionPayload(due({ role: 'coach', with_name: 'N'.repeat(200) }), NOW, APP);
  assert(new TextEncoder().encode(long).length <= MAX_PLAINTEXT_BYTES);
});

Deno.test(
  'the client’s email: their language and zone, the meeting link, escaped, with an idempotency key',
  () => {
    const e = sessionEmail(due({ meeting_url: 'https://meet.example.test/x?a=1&b=2' }), NOW, APP);
    assert(e);
    assertEquals(e.to, 'ana@example.test');
    assertEquals(e.subject, 'Your session tomorrow at 10:00');
    assertStringIncludes(e.text, 'Hi Ana,');
    assertStringIncludes(e.text, 'A reminder of your session with Sam: tomorrow at 10:00 (GMT).');
    assertStringIncludes(e.text, 'Join the session: https://meet.example.test/x?a=1&b=2');
    assertStringIncludes(e.text, 'https://app.example.test/sessions');
    assertStringIncludes(e.html, 'href="https://meet.example.test/x?a=1&amp;b=2"');
    assertEquals(
      e.idempotencyKey,
      'session/00000000-0000-4000-8000-0000000001aa/session_24h/00000000-0000-4000-8000-000000000101',
    );
    const es = sessionEmail(due({ locale: 'es', timezone: 'Europe/Madrid', kind: 'session_1h' }), NOW, APP);
    assert(es);
    assertEquals(es.subject, 'Tu sesión empieza a las 11:00');
    assertStringIncludes(es.text, 'Hola, Ana:');
    assertStringIncludes(es.text, 'Tu sesión con Sam empieza dentro de una hora, a las 11:00 (CET).');
    assert(!es.text.includes('Unirte'), 'no meeting link, no join line');
    assertEquals(sessionEmail(due({ locale: 'es' }), NOW, APP)?.subject, 'Tu sesión de mañana a las 10:00');
    assertEquals(
      sessionEmail(due(), Date.parse('2027-02-08T10:00:00Z'), APP)?.subject,
      'Your session on Wednesday 10 February at 10:00',
    );
  },
);

Deno.test('names are escaped in the email, and a link that isn’t plain https is left out', () => {
  const e = sessionEmail(
    due({ name: '<b>Ana</b>', with_name: 'Sam & <i>Co</i>', meeting_url: 'javascript:alert(1)' }),
    NOW,
    APP,
  );
  assert(e);
  assert(!e.html.includes('<b>Ana') && !e.html.includes('<i>Co'));
  assertStringIncludes(e.html, '&lt;b&gt;Ana&lt;/b&gt;');
  assert(!e.html.includes('javascript:') && !e.text.includes('javascript:'));
});

Deno.test('no email for the coach, nor for a client with no address', () => {
  assertEquals(sessionEmail(due({ role: 'coach', email: 'coach@example.test' }), NOW, APP), null);
  assertEquals(sessionEmail(due({ email: null }), NOW, APP), null);
});

Deno.test('a run sends each push and email once, forgets gone devices, notes successes', async () => {
  const { deps, calls } = fakeDeps([
    [
      due({ devices: [device('d1'), device('d2')] }),
      due({ role: 'coach', email: null, devices: [device('c1')] }),
    ],
  ]);
  const r = await sendSessionReminders(deps, APP);
  assertEquals(calls.claims, 2, 'claims again until nothing is left');
  assertEquals(calls.pushes.length, 3);
  assertEquals(calls.emails.length, 1);
  assertEquals(calls.noted.sort(), ['c1', 'd1', 'd2']);
  assertEquals(r, {
    claimed: 2,
    sent: 3,
    gone: 0,
    failed: 0,
    emailed: 1,
    emailFailed: 0,
    expired: 0,
    more: false,
  });

  const gone = fakeDeps([[due()]], { push: 410, email: false });
  const g = await sendSessionReminders(gone.deps, APP);
  assertEquals(gone.calls.forgot, ['d1']);
  assertEquals([g.gone, g.emailed, g.emailFailed], [1, 0, 1]);

  const refused = fakeDeps([[due()]], { push: 500 });
  assertEquals((await sendSessionReminders(refused.deps, APP)).failed, 1);
});

Deno.test('a reminder whose session has started sends nothing', async () => {
  const { deps, calls } = fakeDeps([[due({ starts_at: '2027-02-09T10:00:00Z' })]]);
  const r = await sendSessionReminders(deps, APP);
  assertEquals([calls.pushes.length, calls.emails.length, r.expired], [0, 0, 2]);
});

Deno.test('an email or push that throws counts as failed, and the run goes on', async () => {
  const { deps, calls } = fakeDeps([[due(), due({ session_id: '00000000-0000-4000-8000-0000000001bb' })]]);
  let first = true;
  deps.sendEmail = (e) => {
    calls.emails.push(e);
    if (first) {
      first = false;
      return Promise.reject(new Error('boom'));
    }
    return Promise.resolve(true);
  };
  const r = await sendSessionReminders(deps, APP);
  assertEquals([r.emailed, r.emailFailed, r.sent], [1, 1, 2]);
});

Deno.test('a full batch claims again; the time budget stops it, saying there is more', async () => {
  let t = NOW;
  const full = Array.from({ length: BATCH }, (_, i) =>
    due({ session_id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, devices: [] }),
  );
  const { deps, calls } = fakeDeps([full, full, full], {
    clock: () => {
      t += BUDGET_MS / 3;
      return t;
    },
  });
  const r = await sendSessionReminders(deps, APP);
  assert(r.more);
  assert(calls.claims < 3);
});

Deno.test('the handler: secret, method, configuration; answers with counts only', async () => {
  const { deps } = fakeDeps([[due()]]);
  const post = (secret?: string) =>
    new Request('http://x/session-reminders', {
      method: 'POST',
      headers: secret ? { 'x-cron-secret': secret } : {},
    });
  assertEquals(
    (await handleSessionReminders(post(SECRET), { secret: SECRET, appUrl: APP, deps: null })).status,
    503,
  );
  assertEquals(
    (await handleSessionReminders(post(SECRET), { secret: 'short', appUrl: APP, deps })).status,
    503,
  );
  assertEquals(
    (await handleSessionReminders(post('wrong'), { secret: SECRET, appUrl: APP, deps })).status,
    401,
  );
  assertEquals(
    (
      await handleSessionReminders(new Request('http://x', { method: 'GET' }), {
        secret: SECRET,
        appUrl: APP,
        deps,
      })
    ).status,
    405,
  );
  const logs: string[] = [];
  const log = console.log;
  console.log = (m: string) => logs.push(m);
  try {
    const res = await handleSessionReminders(post(SECRET), { secret: SECRET, appUrl: APP, deps });
    assertEquals(res.status, 200);
    const body = await res.json();
    assertEquals(body.emailed, 1);
  } finally {
    console.log = log;
  }
  assertEquals(logs, [
    'session-reminders: 1 reminders; devices sent 1, gone 0, failed 0; emails sent 1, failed 0; expired 0',
  ]);
  assert(!logs.join().includes('ana@'), 'no address in the log');
});

Deno.test('the handler: a failed claim logs its step and status only, and asks to try again', async () => {
  const { deps } = fakeDeps([]);
  deps.claim = () => Promise.reject(new Error('claim 503'));
  const errors: string[] = [];
  const err = console.error;
  console.error = (m: string) => errors.push(m);
  try {
    const res = await handleSessionReminders(
      new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': SECRET } }),
      { secret: SECRET, appUrl: APP, deps },
    );
    assertEquals(res.status, 500);
    await res.body?.cancel();
  } finally {
    console.error = err;
  }
  assertEquals(errors, ['session-reminders: claim 503']);
});
