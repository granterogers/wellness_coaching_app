import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  BATCH,
  BUDGET_MS,
  type DueNote,
  handlePurge,
  purge,
  type PurgeDeps,
  secretMatches,
} from './purge_voice_notes.ts';

const SECRET = 'a-shared-secret-of-at-least-thirty-two-characters';
const note = (id: number): DueNote => ({
  id,
  client_id: '00000000-0000-4000-8000-0000000000c1',
  storage_path: `00000000-0000-4000-8000-0000000000c1/${String(id).padStart(8, '0')}-0000-4000-8000-000000000000.m4a`,
});

/** A store of due notes; files and rows go as asked, and every step is recorded. */
function fakes(count: number, opts: { removeFails?: boolean; rowsStay?: boolean; clockStep?: number } = {}) {
  let due = Array.from({ length: count }, (_, i) => note(i + 1));
  const calls: string[] = [];
  let clock = 0;
  const deps: PurgeDeps = {
    listDue: (max) => {
      calls.push(`list ${max}`);
      return Promise.resolve(due.slice(0, max));
    },
    removeFiles: (paths) => {
      calls.push(`files ${paths.length}`);
      return opts.removeFails ? Promise.reject(new Error('remove 503')) : Promise.resolve();
    },
    deleteRows: (ids) => {
      calls.push(`rows ${ids.length}`);
      if (opts.rowsStay) return Promise.resolve(0);
      due = due.filter((n) => !ids.includes(n.id));
      return Promise.resolve(ids.length);
    },
    now: () => (clock += opts.clockStep ?? 1),
  };
  return { deps, calls, left: () => due.length };
}

const post = (secret: string | null, method = 'POST') =>
  new Request('http://local/purge-voice-notes', {
    method,
    headers: secret === null ? {} : { 'x-cron-secret': secret },
  });

Deno.test('removes each batch file first, then rows, until none are due', async () => {
  const f = fakes(BATCH + 5);
  assertEquals(await purge(f.deps), { removed: BATCH + 5, more: false });
  assertEquals(f.calls, [
    `list ${BATCH}`,
    `files ${BATCH}`,
    `rows ${BATCH}`,
    `list ${BATCH}`,
    'files 5',
    'rows 5',
  ]);
  assertEquals(f.left(), 0);
});

Deno.test('nothing due: one look, nothing removed', async () => {
  const f = fakes(0);
  assertEquals(await purge(f.deps), { removed: 0, more: false });
  assertEquals(f.calls, [`list ${BATCH}`]);
});

Deno.test('a Storage failure keeps every row for the next run', async () => {
  const f = fakes(3, { removeFails: true });
  await assertRejects(() => purge(f.deps), Error, 'remove 503');
  assertEquals(f.calls, [`list ${BATCH}`, 'files 3']);
  assertEquals(f.left(), 3);
});

Deno.test('rows that will not go stop the run instead of looping', async () => {
  const f = fakes(3, { rowsStay: true });
  await assertRejects(() => purge(f.deps), Error, 'rows not deleted');
  assertEquals(f.calls.length, 3);
});

Deno.test('stops starting batches once the time budget is spent, saying more are due', async () => {
  const f = fakes(BATCH * 3, { clockStep: BUDGET_MS });
  assertEquals(await purge(f.deps), { removed: BATCH, more: true });
  assertEquals(f.left(), BATCH * 2);
});

Deno.test('the secret must match exactly, and be set to something long enough', () => {
  assertEquals(secretMatches(SECRET, SECRET), true);
  assertEquals(secretMatches(`${SECRET}x`, SECRET), false);
  assertEquals(secretMatches(SECRET.slice(0, -1), SECRET), false);
  assertEquals(secretMatches(null, SECRET), false);
  assertEquals(secretMatches('', ''), false);
  assertEquals(secretMatches('short', 'short'), false);
});

Deno.test('the handler refuses without the secret, and does nothing when not configured', async () => {
  const f = fakes(2);
  for (const [secret, req, status] of [
    [SECRET, post(null), 401],
    [SECRET, post('wrong'), 401],
    [SECRET, post(SECRET, 'GET'), 405],
    ['', post(''), 503],
    ['short', post('short'), 503],
  ] as const) {
    const res = await handlePurge(req, { secret, deps: f.deps });
    assertEquals(res.status, status);
    await res.body?.cancel();
  }
  assertEquals(f.calls, []);
});

Deno.test('the handler purges with the secret and reports a failure without details', async () => {
  const ok = fakes(2);
  const res = await handlePurge(post(SECRET), { secret: SECRET, deps: ok.deps });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { removed: 2, more: false });

  const broken = fakes(2, { removeFails: true });
  const errors: string[] = [];
  const original = console.error;
  console.error = (m: string) => errors.push(m);
  try {
    const failed = await handlePurge(post(SECRET), { secret: SECRET, deps: broken.deps });
    assertEquals(failed.status, 500);
    assertEquals(await failed.json(), { error: 'try_again' });
  } finally {
    console.error = original;
  }
  assertEquals(errors, ['purge-voice-notes: remove 503']);

  // A network error's message names the request's address: only its name is logged.
  const offline = fakes(2);
  offline.deps.deleteRows = () =>
    Promise.reject(
      new TypeError('error sending request for url (https://x.test/rest/v1/voice_notes?id=in.(1,2))'),
    );
  errors.length = 0;
  console.error = (m: string) => errors.push(m);
  try {
    assertEquals((await handlePurge(post(SECRET), { secret: SECRET, deps: offline.deps })).status, 500);
  } finally {
    console.error = original;
  }
  assertEquals(errors, ['purge-voice-notes: TypeError']);
});
