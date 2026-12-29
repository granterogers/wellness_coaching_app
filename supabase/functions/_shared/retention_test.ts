import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import type { OutgoingEmail } from './invite.ts';
import {
  handleRetention,
  HARD_LIMIT_MS,
  longDate,
  MAX_FILE_PAGES,
  reminderEmail,
  retentionAppUrl,
  type RetentionDeps,
  type RetentionRow,
  runRetention,
} from './retention.ts';

const SECRET = 'a-shared-secret-of-at-least-thirty-two-characters';
const APP = 'https://app.example.test/';
const A = '00000000-0000-4000-8000-0000000051a1';
const B = '00000000-0000-4000-8000-0000000051b1';

const remind = (extra: Partial<RetentionRow> = {}): RetentionRow => ({
  action: 'remind',
  user_id: A,
  email: 'ana@example.test',
  locale: 'en',
  name: 'Ana López',
  due_on: '2027-01-10',
  delete_on: '2027-02-09',
  ...extra,
});
const del = (id: string): RetentionRow => ({
  action: 'delete',
  user_id: id,
  email: null,
  locale: null,
  name: null,
  due_on: '2027-01-10',
  delete_on: '2027-01-10',
});

/** Fakes that record what happened, in order. */
function fakes(rows: RetentionRow[], over: Partial<RetentionDeps> = {}) {
  const log: string[] = [];
  const sent: OutgoingEmail[] = [];
  const files = new Map<string, string[]>([[A, [`${A}/one.m4a`, `${A}/two.m4a`]]]);
  let clock = 0;
  const deps: RetentionDeps = {
    claim: (max) => {
      log.push(`claim ${max}`);
      return Promise.resolve(rows);
    },
    sendEmail: (e) => {
      sent.push(e);
      log.push(`email ${e.to}`);
      return Promise.resolve(true);
    },
    reminderSent: (id, due) => {
      log.push(`sent ${id} ${due}`);
      return Promise.resolve();
    },
    mayDelete: () => Promise.resolve(true),
    reminderFailed: (id, due) => {
      log.push(`unclaim ${id} ${due}`);
      return Promise.resolve();
    },
    listFiles: (id) => Promise.resolve(files.get(id) ?? []),
    removeFiles: (paths) => {
      log.push(`remove ${paths.length}`);
      for (const p of paths) {
        const id = p.split('/')[0] ?? '';
        files.set(
          id,
          (files.get(id) ?? []).filter((f) => f !== p),
        );
      }
      return Promise.resolve();
    },
    deleteAccount: (id) => {
      log.push(`delete ${id}`);
      return Promise.resolve(true);
    },
    now: () => clock,
    ...over,
  };
  return { deps, log, sent, tick: (ms: number) => (clock += ms) };
}

Deno.test("longDate writes the day in the person's language", () => {
  assertEquals(longDate('2027-03-14', 'en'), '14 March 2027');
  assertEquals(longDate('2027-03-14', 'es'), '14 de marzo de 2027');
  assertEquals(longDate('2027-01-01', 'en'), '1 January 2027');
});

Deno.test('the reminder names the day, how to get a copy, and links to Me', () => {
  const e = reminderEmail(remind(), APP)!;
  assertEquals(e.to, 'ana@example.test');
  assertEquals(e.subject, 'Your Grant Rogers Wellness data');
  assertStringIncludes(e.text, 'Hi Ana,');
  assertStringIncludes(e.text, 'On 9 February 2027, we’ll delete your account');
  assertStringIncludes(e.text, 'Download my data');
  assertStringIncludes(e.text, 'https://app.example.test/me');
  assertStringIncludes(e.html, 'href="https://app.example.test/me"');
  assertStringIncludes(e.html, '<html lang="en">');
  assertEquals(e.idempotencyKey, `retention/${A}/2027-01-10/2027-02-09`);
  // Never guilt-inducing: no "warning", no "final"; and no promise the app can't keep.
  assert(!/warning|final|last chance|start coaching again/i.test(e.text));
  assertStringIncludes(e.text, 'reply to this email');
});

Deno.test("the reminder in Spanish uses tú and the app's own labels", () => {
  const e = reminderEmail(remind({ locale: 'es', name: 'Lucía' }), APP)!;
  assertEquals(e.subject, 'Tus datos de Grant Rogers Wellness');
  assertStringIncludes(e.text, 'Hola, Lucía:');
  assertStringIncludes(e.text, 'El 9 de febrero de 2027 borraremos tu cuenta');
  assertStringIncludes(e.text, 'Descargar mis datos');
  assertStringIncludes(e.text, 'estados de ánimo');
  assertStringIncludes(e.text, 'Responde a este correo');
  assertStringIncludes(e.html, '<html lang="es">');
});

Deno.test('the reminder escapes what goes into the HTML', () => {
  const e = reminderEmail(remind({ name: '<b>Ana</b> & co' }), APP)!;
  assert(!e.html.includes('<b>Ana</b>'));
  assertStringIncludes(e.html, '&lt;b&gt;Ana&lt;/b&gt;');
});

Deno.test('no reminder without an address, a day, or for another action', () => {
  assertEquals(reminderEmail(remind({ email: null }), APP), null);
  assertEquals(reminderEmail(remind({ delete_on: null }), APP), null);
  assertEquals(reminderEmail(remind({ delete_on: 'soon' }), APP), null);
  assertEquals(reminderEmail(del(A), APP), null);
});

Deno.test(
  "a run sends and confirms the reminders, removes each account's files, then the account",
  async () => {
    const f = fakes([remind(), del(A), del(B)]);
    const r = await runRetention(f.deps, APP);
    assertEquals(r, { reminded: 1, unconfirmed: 0, remindFailed: 0, deleted: 2, kept: 0, failed: 0 });
    assertEquals(f.log, [
      'claim 200',
      'email ana@example.test',
      `sent ${A} 2027-01-10`,
      'remove 2',
      `delete ${A}`,
      `delete ${B}`,
    ]);
  },
);

Deno.test('a reminder sent but not confirmed is counted apart, and never given back', async () => {
  const f = fakes([remind()], { reminderSent: () => Promise.reject(new Error('confirm 503')) });
  const r = await runRetention(f.deps, APP);
  assertEquals(r, { reminded: 0, unconfirmed: 1, remindFailed: 0, deleted: 0, kept: 0, failed: 0 });
  assert(!f.log.some((l) => l.startsWith('unclaim')));
});

Deno.test('an account Postgres no longer lets go keeps its files', async () => {
  const f = fakes([del(A)], { mayDelete: () => Promise.resolve(false) });
  const r = await runRetention(f.deps, APP);
  assertEquals(r, { reminded: 0, unconfirmed: 0, remindFailed: 0, deleted: 0, kept: 1, failed: 0 });
  assertEquals(f.log, ['claim 200']);
});

Deno.test('a reminder that fails gives its claim back', async () => {
  const f = fakes([remind()], { sendEmail: () => Promise.resolve(false) });
  const r = await runRetention(f.deps, APP);
  assertEquals(r.remindFailed, 1);
  assertEquals(f.log.at(-1), `unclaim ${A} 2027-01-10`);
  assert(!f.log.some((l) => l.startsWith('sent')));
});

Deno.test('a reminder that throws gives its claim back too, and the run goes on', async () => {
  const f = fakes([remind(), del(B)], { sendEmail: () => Promise.reject(new Error('boom')) });
  const r = await runRetention(f.deps, APP);
  assertEquals(r.remindFailed, 1);
  assertEquals(r.deleted, 1);
  assert(f.log.includes(`unclaim ${A} 2027-01-10`));
});

Deno.test("a reminder that can't be built (no address) gives its claim back", async () => {
  const f = fakes([remind({ email: null })]);
  const r = await runRetention(f.deps, APP);
  assertEquals(r, { reminded: 0, unconfirmed: 0, remindFailed: 1, deleted: 0, kept: 0, failed: 0 });
  assert(f.log.includes(`unclaim ${A} 2027-01-10`));
});

Deno.test("the account stays when its files can't be removed", async () => {
  const f = fakes([del(A), del(B)], { removeFiles: () => Promise.reject(new Error('remove 500')) });
  const r = await runRetention(f.deps, APP);
  assertEquals(r.failed, 1);
  assertEquals(r.deleted, 1);
  assert(!f.log.includes(`delete ${A}`));
});

Deno.test('files that never go stop after a bounded number of pages', async () => {
  let pages = 0;
  const f = fakes([del(A)], {
    listFiles: () => {
      pages++;
      return Promise.resolve([`${A}/stuck.m4a`]);
    },
    removeFiles: () => Promise.resolve(),
  });
  const r = await runRetention(f.deps, APP);
  assertEquals(r.failed, 1);
  assertEquals(pages, MAX_FILE_PAGES + 1);
  assert(!f.log.includes(`delete ${A}`));
});

Deno.test('removing files stops at the time limit', async () => {
  const f = fakes([del(A)]);
  f.deps.removeFiles = () => {
    f.tick(HARD_LIMIT_MS);
    return Promise.resolve();
  };
  const r = await runRetention(f.deps, APP);
  assertEquals(r.failed, 1);
  assert(!f.log.includes(`delete ${A}`));
});

Deno.test('Postgres may keep an account after all (an invite landed)', async () => {
  const f = fakes([del(B)], { deleteAccount: () => Promise.resolve(false) });
  const r = await runRetention(f.deps, APP);
  assertEquals(r, { reminded: 0, unconfirmed: 0, remindFailed: 0, deleted: 0, kept: 1, failed: 0 });
});

Deno.test('nothing new starts after the hard limit', async () => {
  const f = fakes([remind(), del(A), del(B)]);
  f.deps.claim = () => {
    f.tick(HARD_LIMIT_MS);
    return Promise.resolve([remind(), del(A), del(B)]);
  };
  const r = await runRetention(f.deps, APP);
  assertEquals(r.reminded, 0);
  assertEquals(r.remindFailed, 1);
  assertEquals(r.deleted, 0);
  assertEquals(f.sent.length, 0);
});

Deno.test('the handler needs the secret, POST and its configuration', async () => {
  const req = (secret?: string, method = 'POST') =>
    new Request('https://x.test/functions/v1/retention', {
      method,
      headers: secret ? { 'x-cron-secret': secret } : {},
    });
  const f = fakes([]);
  assertEquals(
    (await handleRetention(req(SECRET), { secret: 'short', appUrl: APP, deps: f.deps })).status,
    503,
  );
  assertEquals(
    (await handleRetention(req(SECRET), { secret: SECRET, appUrl: null, deps: f.deps })).status,
    503,
  );
  assertEquals((await handleRetention(req(SECRET), { secret: SECRET, appUrl: APP, deps: null })).status, 503);
  assertEquals(
    (await handleRetention(req(SECRET, 'GET'), { secret: SECRET, appUrl: APP, deps: f.deps })).status,
    405,
  );
  assertEquals(
    (await handleRetention(req('wrong'), { secret: SECRET, appUrl: APP, deps: f.deps })).status,
    401,
  );
  assertEquals((await handleRetention(req(), { secret: SECRET, appUrl: APP, deps: f.deps })).status, 401);
  assertEquals(f.log, []);
  const ok = await handleRetention(req(SECRET), { secret: SECRET, appUrl: APP, deps: f.deps });
  assertEquals(ok.status, 200);
  assertEquals(await ok.json(), {
    reminded: 0,
    unconfirmed: 0,
    remindFailed: 0,
    deleted: 0,
    kept: 0,
    failed: 0,
  });
});

Deno.test('a failed claim answers 500 and logs only the step and status', async () => {
  const logged: string[] = [];
  const original = console.error;
  console.error = (m: string) => logged.push(m);
  try {
    const f = fakes([], { claim: () => Promise.reject(new Error('claim 503')) });
    const res = await handleRetention(
      new Request('https://x.test/', { method: 'POST', headers: { 'x-cron-secret': SECRET } }),
      { secret: SECRET, appUrl: APP, deps: f.deps },
    );
    assertEquals(res.status, 500);
    assertEquals(logged, ['retention: claim 503']);
    const g = fakes([], { claim: () => Promise.reject(new TypeError(`fetch failed for ${A}`)) });
    await handleRetention(
      new Request('https://x.test/', { method: 'POST', headers: { 'x-cron-secret': SECRET } }),
      { secret: SECRET, appUrl: APP, deps: g.deps },
    );
    assertEquals(logged[1], 'retention: TypeError');
  } finally {
    console.error = original;
  }
});

Deno.test('the app address: https, or local http only on a local stack', () => {
  assertEquals(retentionAppUrl(undefined, false), 'https://app.grantrogerswellness.com');
  assertEquals(retentionAppUrl(' https://app.example.test/ ', false), 'https://app.example.test');
  assertEquals(retentionAppUrl('http://app.example.test', false), null);
  assertEquals(retentionAppUrl('http://localhost:4173', false), null);
  assertEquals(retentionAppUrl('http://localhost:4173', true), 'http://localhost:4173');
  assertEquals(retentionAppUrl('http://evil.example.test', true), null);
  assertEquals(retentionAppUrl('https://u:p@app.example.test', false), null);
  assertEquals(retentionAppUrl('https://app.example.test/?x=1', false), null);
  assertEquals(retentionAppUrl('not a url', false), null);
});

Deno.test('an account goes only after its files in both buckets, voice notes and video notes', async () => {
  const buckets = new Map<string, string[]>([
    ['voice-notes', [`${A}/one.m4a`]],
    ['video-notes', [`${A}/two.mp4`, `${A}/three.webm`]],
  ]);
  const removed: string[] = [];
  const f = fakes([del(A)], {
    listFiles: (id, bucket) =>
      Promise.resolve((buckets.get(bucket) ?? []).filter((p) => p.startsWith(`${id}/`))),
    removeFiles: (paths, bucket) => {
      removed.push(`${bucket} ${paths.join(' ')}`);
      buckets.set(
        bucket,
        (buckets.get(bucket) ?? []).filter((p) => !paths.includes(p)),
      );
      return Promise.resolve();
    },
  });
  const r = await runRetention(f.deps, APP);
  assertEquals(r.deleted, 1);
  assertEquals(removed, [`voice-notes ${A}/one.m4a`, `video-notes ${A}/two.mp4 ${A}/three.webm`]);
});

Deno.test('and after its profile photo', async () => {
  const buckets = new Map<string, string[]>([['profile-photos', [`${A}/me.jpg`]]]);
  const removed: string[] = [];
  const f = fakes([del(A)], {
    listFiles: (id, bucket) =>
      Promise.resolve((buckets.get(bucket) ?? []).filter((p) => p.startsWith(`${id}/`))),
    removeFiles: (paths, bucket) => {
      removed.push(`${bucket} ${paths.join(' ')}`);
      buckets.set(
        bucket,
        (buckets.get(bucket) ?? []).filter((p) => !paths.includes(p)),
      );
      return Promise.resolve();
    },
  });
  const r = await runRetention(f.deps, APP);
  assertEquals(r.deleted, 1);
  assertEquals(removed, [`profile-photos ${A}/me.jpg`]);
});
