import { assert, assertEquals, assertFalse, assertStringIncludes } from 'jsr:@std/assert@1';
import type { Device } from './send_reminders.ts';
import {
  BATCH,
  BUDGET_MS,
  HARD_LIMIT_MS,
  MAX_TTL_S,
  type MessageDeps,
  messagePayload,
  type MessagePushDue,
  parseMessagePushes,
  sendMessagePushes,
} from './message_pushes.ts';
import { handleSessionReminders, type SessionDeps } from './session_reminders.ts';

const APP = 'https://app.example.test/';
const NOW = Date.parse('2027-02-09T10:07:00Z');
const COACH = '00000000-0000-4000-8000-0000000000c0';
const ANA = '00000000-0000-4000-8000-000000000101';
const SECRET = 'a-shared-secret-of-at-least-thirty-two-characters';

const device = (id: string): Device => ({
  id,
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  p256dh: 'B' + 'A'.repeat(86),
  auth: 'A'.repeat(22),
});
const due = (extra: Partial<MessagePushDue> = {}): MessagePushDue => ({
  user_id: ANA,
  role: 'client',
  locale: 'en',
  coach_id: COACH,
  client_id: ANA,
  from_name: 'Sam Coach',
  messages: 1,
  latest_at: '2027-02-09T10:00:00Z',
  devices: [device('d1')],
  ...extra,
});

function fakeDeps(batches: MessagePushDue[][], opts: { push?: number; clock?: () => number } = {}) {
  const calls = {
    claims: 0,
    pushes: [] as { id: string; payload: string; ttl: number }[],
    forgot: [] as string[],
    noted: [] as string[],
  };
  const deps: MessageDeps = {
    claim: () => Promise.resolve(batches[calls.claims++] ?? []),
    send: (d, payload, ttl) => {
      calls.pushes.push({ id: d.id, payload, ttl });
      const status = opts.push ?? 201;
      return Promise.resolve({ ok: status < 300, gone: status === 404 || status === 410 });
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

Deno.test(
  'the client’s push: from their coach, never by name, how many, never the words; opens their messages',
  () => {
    const one = JSON.parse(messagePayload(due(), APP));
    assertEquals(one.title, 'Message from your coach');
    assertFalse(JSON.stringify(one).includes('Sam'), 'the coach is never named to the client');
    assertEquals(one.body, 'Tap to read it.');
    assertEquals(one.url, 'https://app.example.test/sessions/messages');
    assertEquals(one.notification.tag, `message-${COACH}`);
    const es = JSON.parse(messagePayload(due({ locale: 'es', messages: 3 }), APP));
    assertEquals(es.title, 'Mensaje de tu coach');
    assertEquals(es.body, '3 mensajes nuevos. Toca para leerlos.');
    assertEquals(es.notification.lang, 'es');
    const many = JSON.parse(messagePayload(due({ messages: 2 }), APP));
    assertEquals(many.body, '2 new messages. Tap to read them.');
    assertEquals(JSON.parse(messagePayload(due({ from_name: '' }), APP)).title, 'Message from your coach');
  },
);

Deno.test('the coach’s push opens that client’s thread, tagged per client', () => {
  const p = JSON.parse(messagePayload(due({ role: 'coach', user_id: COACH, from_name: 'Ana Hughes' }), APP));
  assertEquals(p.title, 'Message from Ana');
  assertEquals(p.url, `https://app.example.test/coach/clients/${ANA}/messages`);
  assertEquals(p.notification.tag, `message-${ANA}`);
  const es = JSON.parse(messagePayload(due({ role: 'coach', locale: 'es', from_name: 'Ana Hughes' }), APP));
  assertEquals(es.title, 'Mensaje de Ana');
  const nameless = JSON.parse(messagePayload(due({ role: 'coach', from_name: '' }), APP));
  assertEquals(nameless.title, 'New message');
  assertEquals(
    JSON.parse(messagePayload(due({ role: 'coach', from_name: '', locale: 'es' }), APP)).title,
    'Mensaje nuevo',
  );
});

Deno.test('a run pushes each device once, forgets gone ones, notes successes', async () => {
  const { deps, calls } = fakeDeps([
    [due({ devices: [device('d1'), device('d2')] }), due({ role: 'coach', devices: [device('c1')] })],
  ]);
  const r = await sendMessagePushes(deps, APP);
  assertEquals(calls.claims, 2, 'claims again until nothing is left');
  assertEquals(calls.pushes.length, 3);
  assertEquals(calls.noted.sort(), ['c1', 'd1', 'd2']);
  assertEquals(r, { claimed: 2, sent: 3, gone: 0, failed: 0, expired: 0, more: false });
  // TTL: the rest of the day since the latest message (written 7 minutes ago).
  assertEquals(calls.pushes[0]?.ttl, MAX_TTL_S - 7 * 60);

  const gone = fakeDeps([[due()]], { push: 410 });
  const g = await sendMessagePushes(gone.deps, APP);
  assertEquals(gone.calls.forgot, ['d1']);
  assertEquals(g.gone, 1);
  const refused = fakeDeps([[due()]], { push: 500 });
  assertEquals((await sendMessagePushes(refused.deps, APP)).failed, 1);
});

Deno.test('a message a day old is no news: nothing is pushed', async () => {
  const { deps, calls } = fakeDeps([
    [due({ latest_at: '2027-02-08T10:06:00Z', devices: [device('d1'), device('d2')] })],
  ]);
  const r = await sendMessagePushes(deps, APP);
  assertEquals(calls.pushes.length, 0);
  assertEquals(r.expired, 2);
});

Deno.test('stops at its budget, and sends nothing past the hard limit', async () => {
  let t = NOW;
  const busy = fakeDeps([[due()], [due()], [due()]], {
    clock: () => {
      t += BUDGET_MS / 2;
      return t;
    },
  });
  const r = await sendMessagePushes(busy.deps, APP);
  assert(r.more, 'says there is more');
  assert(busy.calls.claims < 3);
  let late = NOW;
  const slow = fakeDeps([[due()]], {
    clock: () => {
      const now = late;
      late += HARD_LIMIT_MS;
      return now;
    },
  });
  const s = await sendMessagePushes(slow.deps, APP);
  assertEquals(slow.calls.pushes.length, 0);
  assertEquals(s.failed, 1);
  assert(BATCH > 0);
});

Deno.test('parseMessagePushes keeps what it can read and counts the rest', () => {
  const ok = { ...due(), devices: [device('d1'), { id: 1 }] };
  const { rows, unreadable } = parseMessagePushes([ok, { user_id: ANA }, null, { ...ok, role: 'admin' }]);
  assertEquals(unreadable, 3);
  assertEquals(rows.length, 1);
  assertEquals(rows[0]?.devices.length, 1, 'a device it can’t read is left out');
  assertEquals(parseMessagePushes([{ ...ok, locale: 'fr', from_name: null }]).rows[0]?.locale, 'en');
  assertEquals(parseMessagePushes([{ ...ok, from_name: null }]).rows[0]?.from_name, '');
});

Deno.test(
  'session-reminders sends the message pushes after the reminders, and answers with both counts',
  async () => {
    const session: SessionDeps = {
      claim: () => Promise.resolve([]),
      send: () => Promise.resolve({ ok: true, gone: false }),
      sendEmail: () => Promise.resolve(true),
      forget: () => Promise.resolve(),
      noteSuccess: () => Promise.resolve(),
      now: () => NOW,
    };
    const { deps, calls } = fakeDeps([[due()]]);
    const req = () => new Request('https://x.test', { method: 'POST', headers: { 'x-cron-secret': SECRET } });
    const res = await handleSessionReminders(req(), {
      secret: SECRET,
      appUrl: APP,
      deps: session,
      messages: deps,
    });
    assertEquals(res.status, 200);
    const body = await res.json();
    assertEquals(body.messages.sent, 1);
    assertEquals(body.claimed, 0);
    assertStringIncludes(calls.pushes[0]?.payload ?? '', 'Message from your coach');
    const without = await handleSessionReminders(req(), { secret: SECRET, appUrl: APP, deps: session });
    assertFalse('messages' in (await without.json()), 'without message deps, the answer is as before');
    const failing: MessageDeps = { ...deps, claim: () => Promise.reject(new Error('claim messages 500')) };
    const broken = await handleSessionReminders(req(), {
      secret: SECRET,
      appUrl: APP,
      deps: session,
      messages: failing,
    });
    assertEquals(broken.status, 500);
  },
);
