import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import {
  appUrlFrom,
  BATCH,
  BUDGET_MS,
  type Device,
  type Due,
  handleReminders,
  type ReminderDeps,
  reminderPayload,
  sendDue,
} from './send_reminders.ts';
import { MAX_PLAINTEXT_BYTES } from './webpush.ts';

const SECRET = 'a-shared-secret-of-at-least-thirty-two-characters';
const APP = 'https://app.example.test/';

const device = (id: string): Device => ({
  id,
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  p256dh: 'B' + 'A'.repeat(86),
  auth: 'A'.repeat(22),
});
const due = (n: number, devices: Device[], extra: Partial<Due> = {}): Due => ({
  user_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  kind: 'daily',
  local_date: '2027-01-11',
  locale: 'en',
  left_count: 2,
  expires_at: '2027-01-11T10:04:00Z',
  devices,
  ...extra,
});

/** Claims hand out `queue` in batches; sends answer from `answers` by device id (default ok). */
function fakes(
  queue: Due[],
  answers: Record<string, 'ok' | 'gone' | 'fail' | 'throw'> = {},
  clockStep = 1,
): { deps: ReminderDeps; calls: string[]; payloads: Record<string, string>; ttls: Record<string, number> } {
  const calls: string[] = [];
  const payloads: Record<string, string> = {};
  const ttls: Record<string, number> = {};
  let clock = 0;
  const deps: ReminderDeps = {
    claim: (at, max) => {
      calls.push(`claim ${at} ${max}`);
      return Promise.resolve(queue.splice(0, max));
    },
    send: (d, payload, ttl) => {
      payloads[d.id] = payload;
      ttls[d.id] = ttl;
      const a = answers[d.id] ?? 'ok';
      if (a === 'throw') return Promise.reject(new Error('Push send failed: TypeError'));
      return Promise.resolve({ ok: a === 'ok', gone: a === 'gone' });
    },
    forget: (ids) => {
      calls.push(`forget ${[...ids].sort().join(',')}`);
      return Promise.resolve();
    },
    noteSuccess: (ids) => {
      calls.push(`note ${[...ids].sort().join(',')}`);
      return Promise.resolve();
    },
    now: () => Date.UTC(2027, 0, 11, 8, 4) + (clock += clockStep) - clockStep,
  };
  return { deps, calls, payloads, ttls };
}

Deno.test('the daily reminder: warm, in the person’s language, with what’s left, opening Today', () => {
  const one = JSON.parse(
    reminderPayload({ kind: 'daily', local_date: '2027-01-11', locale: 'en', left_count: 1 }, APP),
  );
  assertEquals(one.title, 'A gentle reminder');
  assertEquals(one.body, 'Your practice for today is waiting, whenever suits you.');
  assertEquals(one.url, 'https://app.example.test/today');
  assertEquals(one.notification, {
    title: 'A gentle reminder',
    body: 'Your practice for today is waiting, whenever suits you.',
    navigate: 'https://app.example.test/today',
    lang: 'en',
    tag: 'daily-2027-01-11',
  });
  assertEquals([one.badge, one.app_badge, one.web_push], [1, 1, 8030]);
  const es = JSON.parse(
    reminderPayload({ kind: 'daily', local_date: '2027-01-11', locale: 'es', left_count: 3 }, APP),
  );
  assertEquals(
    [es.title, es.body, es.notification.lang],
    ['Un recordatorio amable', 'Tus 3 prácticas de hoy te esperan, cuando te venga bien.', 'es'],
  );
  const esOne = JSON.parse(
    reminderPayload({ kind: 'daily', local_date: '2027-01-11', locale: 'es', left_count: 1 }, APP),
  );
  assertEquals(esOne.body, 'Tu práctica de hoy te espera, cuando te venga bien.');
  const en = JSON.parse(
    reminderPayload({ kind: 'daily', local_date: '2027-01-11', locale: 'en', left_count: 4 }, APP),
  );
  assertEquals(en.body, 'Your 4 practices for today are waiting, whenever suits you.');
});

Deno.test('the weekly reflection reminder opens Week and sets no badge', () => {
  for (const [locale, title] of [
    ['en', 'Your week'],
    ['es', 'Tu semana'],
  ] as const) {
    const p = JSON.parse(
      reminderPayload({ kind: 'reflection', local_date: '2027-01-17', locale, left_count: 0 }, APP),
    );
    assertEquals(p.title, title);
    assertEquals(p.url, 'https://app.example.test/week');
    assertEquals(p.notification.tag, 'reflection-2027-01-17');
    assertEquals([p.app_badge, p.badge], [undefined, undefined]);
  }
});

Deno.test('a reminder stays well inside the push size limit', () => {
  for (const locale of ['en', 'es'] as const) {
    const p = reminderPayload(
      { kind: 'daily', local_date: '2027-01-11', locale, left_count: 999 },
      APP + 'x'.repeat(200),
    );
    assert(new TextEncoder().encode(p).length < MAX_PLAINTEXT_BYTES / 4, `${locale}: ${p.length}`);
  }
});

Deno.test(
  'every device of every claimed reminder is sent to; gone ones are forgotten, successes noted',
  async () => {
    const { deps, calls, payloads } = fakes(
      [
        due(1, [device('a'), device('b')]),
        due(2, [device('c')], { locale: 'es', left_count: 1 }),
        due(3, [device('d'), device('e')]),
      ],
      { b: 'gone', d: 'fail', e: 'throw' },
    );
    const result = await sendDue(deps, APP);
    assertEquals(result, { claimed: 3, sent: 2, gone: 1, failed: 2, expired: 0, more: false });
    // Claims until one finds nothing (a short batch may only mean an overlapping run took the rest).
    assertEquals(calls, [
      `claim 2027-01-11T08:04:00.000Z ${BATCH}`,
      'forget b',
      'note a,c',
      `claim 2027-01-11T08:04:00.000Z ${BATCH}`,
    ]);
    assertStringIncludes(payloads.c ?? '', 'Tu práctica de hoy');
    assertEquals(payloads.a, payloads.b);
  },
);

Deno.test('a push service that doesn’t answer counts as failed, and the run goes on', async () => {
  const { deps, calls } = fakes([due(1, [device('slow'), device('ok')])]);
  const send = deps.send;
  deps.send = (d, p, t) => (d.id === 'slow' ? new Promise(() => undefined) : send(d, p, t));
  assertEquals(await sendDue(deps, APP, 10), {
    claimed: 1,
    sent: 1,
    gone: 0,
    failed: 1,
    expired: 0,
    more: false,
  });
  assert(calls.includes('note ok'));
});

Deno.test(
  'each push lives only until its reminder stops being true; one already past it isn’t sent',
  async () => {
    const { deps, ttls } = fakes(
      [
        due(1, [device('a')]),
        due(2, [device('b'), device('c')], { expires_at: '2027-01-11T08:04:00Z' }),
        due(3, [device('d')], { kind: 'reflection', expires_at: '2027-01-11T09:04:00.500Z' }),
      ],
      {},
      0,
    );
    const r = await sendDue(deps, APP);
    assertEquals(r, { claimed: 3, sent: 2, gone: 0, failed: 0, expired: 2, more: false });
    assertEquals(ttls, { a: 7200, d: 3600 });
  },
);

Deno.test('APP_URL: normalised, https only, the production address when unset', () => {
  assertEquals(appUrlFrom(undefined), 'https://app.grantrogerswellness.com');
  assertEquals(appUrlFrom(''), 'https://app.grantrogerswellness.com');
  assertEquals(appUrlFrom(' https://staging.example.test/ \n'), 'https://staging.example.test');
  assertEquals(appUrlFrom('https://example.test/app//'), 'https://example.test/app');
  for (const bad of [
    'http://example.test',
    'not a url',
    'https://u:p@example.test',
    'https://example.test/?x=1',
  ]) {
    assertEquals(appUrlFrom(bad), null, bad);
  }
});

Deno.test('nothing due: one claim, nothing else', async () => {
  const { deps, calls } = fakes([]);
  assertEquals(await sendDue(deps, APP), {
    claimed: 0,
    sent: 0,
    gone: 0,
    failed: 0,
    expired: 0,
    more: false,
  });
  assertEquals(calls.length, 1);
});

Deno.test('a full batch claims again; the time budget stops it, saying there is more', async () => {
  const many = Array.from({ length: BATCH * 3 }, (_, i) => due(i, [device(`d${i}`)]));
  const all = fakes([...many]);
  const r = await sendDue(all.deps, APP);
  assertEquals([r.claimed, r.sent, r.more], [BATCH * 3, BATCH * 3, false]);
  assertEquals(all.calls.filter((c) => c.startsWith('claim')).length, 4);
  // Every claim in a run asks for the same instant, so the window doesn't move under it.
  assertEquals(new Set(all.calls.filter((c) => c.startsWith('claim'))).size, 1);
  const slow = fakes([...many], {}, BUDGET_MS);
  const s = await sendDue(slow.deps, APP);
  assertEquals([s.claimed, s.more], [BATCH, true]);
});

Deno.test(
  'the handler: not configured, wrong method, wrong secret, then a run answered in counts',
  async () => {
    const post = (secret?: string) =>
      new Request('http://local/send-reminders', {
        method: 'POST',
        headers: secret === undefined ? {} : { 'x-cron-secret': secret },
      });
    const { deps } = fakes([due(1, [device('a')])]);
    assertEquals((await handleReminders(post(SECRET), { secret: 'short', appUrl: APP, deps })).status, 503);
    assertEquals(
      (await handleReminders(post(SECRET), { secret: SECRET, appUrl: APP, deps: null })).status,
      503,
    );
    assertEquals(
      (await handleReminders(new Request('http://local/x'), { secret: SECRET, appUrl: APP, deps })).status,
      405,
    );
    assertEquals((await handleReminders(post(), { secret: SECRET, appUrl: APP, deps })).status, 401);
    assertEquals(
      (await handleReminders(post(SECRET.slice(1)), { secret: SECRET, appUrl: APP, deps })).status,
      401,
    );
    const ok = await handleReminders(post(SECRET), { secret: SECRET, appUrl: APP, deps });
    assertEquals(
      [ok.status, await ok.json()],
      [200, { claimed: 1, sent: 1, gone: 0, failed: 0, expired: 0, more: false }],
    );
  },
);

Deno.test(
  'a failure logs no address, name or language: only a step and a status, or an error name',
  async () => {
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args.join(' '));
    };
    try {
      const { deps } = fakes([]);
      deps.claim = () =>
        Promise.reject(
          new TypeError(
            'error sending request for url (https://x.supabase.co/rest/v1/rpc/claim_reminders?secret)',
          ),
        );
      const r = await handleReminders(
        new Request('http://local/x', { method: 'POST', headers: { 'x-cron-secret': SECRET } }),
        { secret: SECRET, appUrl: APP, deps },
      );
      assertEquals(r.status, 500);
      deps.claim = () => Promise.reject(new Error('claim 503'));
      await handleReminders(
        new Request('http://local/x', { method: 'POST', headers: { 'x-cron-secret': SECRET } }),
        {
          secret: SECRET,
          appUrl: APP,
          deps,
        },
      );
    } finally {
      console.error = original;
    }
    assertEquals(logged, ['send-reminders: TypeError', 'send-reminders: claim 503']);
  },
);
