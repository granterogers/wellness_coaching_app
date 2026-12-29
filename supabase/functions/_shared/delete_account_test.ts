import { assertEquals } from 'jsr:@std/assert@1';
import { type Account, BUDGET_MS, CONFIRM, type DeleteDeps, handleDeleteAccount } from './delete_account.ts';

const ME = '00000000-0000-4000-8000-0000000000c1';
const CLIENT: Account = { id: ME, role: 'client' };

/** A storage folder and an Auth that record what was asked of them. */
function fakes(
  opts: {
    me?: Account | null | 'unauthorised';
    files?: string[];
    /** Files that appear after the first deletion attempt (a voice note sent from another device). */
    late?: string[];
    listFails?: boolean;
    /** How many deleteUser calls fail before one works (Infinity: never). */
    authRefusals?: number;
    /** The sign-in account Auth still has for the token, when there's no profile. */
    authUser?: string | null | 'unauthorised';
  } = {},
) {
  const folder = new Set(opts.files ?? []);
  const calls = { list: 0, removed: [] as string[][], deleted: [] as string[], logs: [] as string[] };
  let refusals = opts.authRefusals ?? 0;
  const deps: DeleteDeps = {
    whoAmI: () => Promise.resolve(opts.me === undefined ? CLIENT : opts.me),
    authUserId: () => Promise.resolve(opts.authUser ?? null),
    listFiles: (id) => {
      calls.list++;
      if (opts.listFails) return Promise.reject(new TypeError('network'));
      return Promise.resolve([...folder].filter((p) => p.startsWith(`${id}/`)).slice(0, 2));
    },
    removeFiles: (paths) => {
      calls.removed.push(paths);
      for (const p of paths) folder.delete(p);
      return Promise.resolve();
    },
    deleteUser: (id) => {
      calls.deleted.push(id);
      if (folder.size > 0) return Promise.resolve(false);
      if (refusals > 0) {
        refusals--;
        for (const p of opts.late ?? []) folder.add(p);
        return Promise.resolve(false);
      }
      return Promise.resolve(true);
    },
    allowedOrigins: ['https://app.example.test'],
    log: (m) => calls.logs.push(m),
  };
  return { deps, calls, folder };
}

const request = (body: unknown = { confirm: CONFIRM }, init: RequestInit = {}) =>
  new Request('https://fn.example.test/delete-account', {
    method: 'POST',
    headers: {
      authorization: 'Bearer token',
      'content-type': 'application/json',
      origin: 'https://app.example.test',
    },
    body: JSON.stringify(body),
    ...init,
  });

Deno.test('removes every voice-note file, page by page, then the account', async () => {
  const files = [`${ME}/a.m4a`, `${ME}/b.webm`, `${ME}/c.m4a`];
  const { deps, calls, folder } = fakes({ files });
  const res = await handleDeleteAccount(request(), deps);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { deleted: true });
  assertEquals(folder.size, 0);
  assertEquals(calls.removed.flat().sort(), files);
  assertEquals(calls.deleted, [ME]);
  assertEquals(res.headers.get('access-control-allow-origin'), 'https://app.example.test');
});

Deno.test('a client with no files is deleted straight away', async () => {
  const { deps, calls } = fakes();
  assertEquals((await handleDeleteAccount(request(), deps)).status, 200);
  assertEquals(calls.removed, []);
  assertEquals(calls.deleted, [ME]);
});

Deno.test(
  'a note sent from another device mid-way is swept up, and the deletion tried once more',
  async () => {
    const { deps, calls } = fakes({ files: [`${ME}/a.m4a`], late: [`${ME}/late.m4a`], authRefusals: 1 });
    assertEquals((await handleDeleteAccount(request(), deps)).status, 200);
    assertEquals(calls.removed.flat(), [`${ME}/a.m4a`, `${ME}/late.m4a`]);
    assertEquals(calls.deleted, [ME, ME]);
  },
);

Deno.test('the coach cannot delete their account here, and nothing is touched', async () => {
  const { deps, calls } = fakes({ me: { id: ME, role: 'coach' }, files: [`${ME}/a.m4a`] });
  const res = await handleDeleteAccount(request(), deps);
  assertEquals(res.status, 403);
  assertEquals([calls.list, calls.deleted.length], [0, 0]);
});

Deno.test('a refused token or no profile deletes nothing', async () => {
  for (const [me, status] of [
    ['unauthorised', 401],
    [null, 404],
  ] as const) {
    const { deps, calls } = fakes({ me });
    assertEquals((await handleDeleteAccount(request(), deps)).status, status);
    assertEquals([calls.list, calls.deleted.length], [0, 0]);
  }
});

Deno.test('without the confirmation, a bearer token or POST, nothing happens', async () => {
  const { deps, calls } = fakes();
  assertEquals((await handleDeleteAccount(request({}), deps)).status, 400);
  assertEquals((await handleDeleteAccount(request({ confirm: 'yes' }), deps)).status, 400);
  assertEquals(
    (await handleDeleteAccount(request(undefined, { headers: { 'content-type': 'application/json' } }), deps))
      .status,
    401,
  );
  const get = new Request('https://fn.example.test/delete-account', {
    headers: { authorization: 'Bearer t' },
  });
  assertEquals((await handleDeleteAccount(get, deps)).status, 405);
  const preflight = new Request('https://fn.example.test/delete-account', { method: 'OPTIONS' });
  assertEquals((await handleDeleteAccount(preflight, deps)).status, 204);
  assertEquals(calls.deleted, []);
});

Deno.test(
  'when the files cannot be removed, the account stays and the client is asked to try again',
  async () => {
    const { deps, calls } = fakes({ files: [`${ME}/a.m4a`], listFails: true });
    const res = await handleDeleteAccount(request(), deps);
    assertEquals(res.status, 500);
    assertEquals(await res.json(), { error: 'try_again' });
    assertEquals(calls.deleted, []);
    assertEquals(calls.logs, ['delete-account: storage failed (TypeError)']);
  },
);

Deno.test('a listing that names a file outside the person’s folder stops everything', async () => {
  const { deps, calls } = fakes();
  deps.listFiles = () => Promise.resolve([`someone-else/x.m4a`]);
  assertEquals((await handleDeleteAccount(request(), deps)).status, 500);
  assertEquals([calls.removed.length, calls.deleted.length], [0, 0]);
});

Deno.test('when Auth keeps refusing, the client is asked to try again (and no data is logged)', async () => {
  const { deps, calls } = fakes({ authRefusals: Infinity });
  const res = await handleDeleteAccount(request(), deps);
  assertEquals(res.status, 500);
  assertEquals(calls.deleted, [ME, ME]);
  assertEquals(calls.logs, ['delete-account: the account could not be deleted']);
});

Deno.test('files that cannot be removed stop the sweep at once, and the account stays', async () => {
  const { deps, calls } = fakes({ files: [`${ME}/a.m4a`] });
  deps.removeFiles = (paths) => {
    calls.removed.push(paths);
    return Promise.resolve();
  };
  assertEquals((await handleDeleteAccount(request(), deps)).status, 500);
  assertEquals([calls.list, calls.removed.length, calls.deleted.length], [2, 1, 0]);
});

Deno.test('a sign-in account whose invite never landed (no profile) is still deleted', async () => {
  const orphan = '00000000-0000-4000-8000-0000000000c9';
  const { deps, calls } = fakes({ me: null, authUser: orphan });
  const res = await handleDeleteAccount(request(), deps);
  assertEquals([res.status, await res.json()], [200, { deleted: true }]);
  assertEquals([calls.list, calls.deleted], [0, [orphan]]);
});

Deno.test('a folder made by hand inside the person’s folder stops the sweep with its own log', async () => {
  const { deps, calls } = fakes({ files: [`${ME}/a.webm`, `${ME}/stray/`] });
  const res = await handleDeleteAccount(request(), deps);
  assertEquals([res.status, await res.json()], [500, { error: 'try_again' }]);
  assertEquals([calls.removed.length, calls.deleted.length], [0, 0]);
  assertEquals(calls.logs, [
    'delete-account: a folder inside the voice-notes folder needs removing by hand',
    'delete-account: files could not all be removed',
  ]);
});

Deno.test('no profile and an ended session: refused, nothing deleted', async () => {
  const { deps, calls } = fakes({ me: null, authUser: 'unauthorised' });
  assertEquals((await handleDeleteAccount(request(), deps)).status, 401);
  assertEquals(calls.deleted, []);
});

Deno.test('a sweep that runs out of time stops before the next step, so the app gets an answer', async () => {
  let clock = 0;
  const { deps, calls } = fakes({ files: [`${ME}/a.webm`, `${ME}/b.webm`, `${ME}/c.webm`] });
  const list = deps.listFiles;
  deps.listFiles = (id, bucket) => {
    clock += BUDGET_MS + 1; // the first listing takes longer than the whole budget
    return list(id, bucket);
  };
  deps.now = () => clock;
  const res = await handleDeleteAccount(request(), deps);
  assertEquals([res.status, await res.json()], [500, { error: 'try_again' }]);
  assertEquals([calls.list, calls.removed.length, calls.deleted.length], [1, 0, 0]);
  assertEquals(calls.logs, ['delete-account: out of time']);
});

Deno.test('video-note files go too, from their own bucket, before the account', async () => {
  const buckets = new Map<string, Set<string>>([
    ['voice-notes', new Set([`${ME}/a.m4a`])],
    ['video-notes', new Set([`${ME}/b.mp4`, `${ME}/c.webm`, `${ME}/d.mp4`])],
  ]);
  const removed: [string, string[]][] = [];
  const { deps, calls } = fakes();
  deps.listFiles = (id, bucket) =>
    Promise.resolve([...(buckets.get(bucket) ?? [])].filter((p) => p.startsWith(`${id}/`)).slice(0, 2));
  deps.removeFiles = (paths, bucket) => {
    removed.push([bucket, paths]);
    for (const p of paths) buckets.get(bucket)?.delete(p);
    return Promise.resolve();
  };
  const res = await handleDeleteAccount(request(), deps);
  assertEquals(res.status, 200);
  assertEquals(removed, [
    ['voice-notes', [`${ME}/a.m4a`]],
    ['video-notes', [`${ME}/b.mp4`, `${ME}/c.webm`]],
    ['video-notes', [`${ME}/d.mp4`]],
  ]);
  assertEquals(calls.deleted, [ME]);
});

Deno.test('a video bucket that fails keeps the account', async () => {
  const { deps, calls } = fakes({ files: [`${ME}/a.m4a`] });
  const list = deps.listFiles;
  deps.listFiles = (id, bucket) =>
    bucket === 'video-notes' ? Promise.reject(new TypeError('network')) : list(id, bucket);
  const res = await handleDeleteAccount(request(), deps);
  assertEquals([res.status, await res.json()], [500, { error: 'try_again' }]);
  assertEquals(calls.deleted, []);
});

Deno.test('the profile photo goes too, from its own bucket, before the account', async () => {
  const buckets = new Map<string, Set<string>>([
    ['voice-notes', new Set([`${ME}/a.m4a`])],
    ['profile-photos', new Set([`${ME}/p.jpg`, `${ME}/q.jpg`])],
  ]);
  const removed: [string, string[]][] = [];
  const { deps, calls } = fakes();
  deps.listFiles = (id, bucket) =>
    Promise.resolve([...(buckets.get(bucket) ?? [])].filter((p) => p.startsWith(`${id}/`)));
  deps.removeFiles = (paths, bucket) => {
    removed.push([bucket, paths]);
    for (const p of paths) buckets.get(bucket)?.delete(p);
    return Promise.resolve();
  };
  const res = await handleDeleteAccount(request(), deps);
  assertEquals(res.status, 200);
  assertEquals(removed, [
    ['voice-notes', [`${ME}/a.m4a`]],
    ['profile-photos', [`${ME}/p.jpg`, `${ME}/q.jpg`]],
  ]);
  assertEquals(calls.deleted, [ME]);
});

Deno.test('a photo bucket that fails keeps the account', async () => {
  const { deps, calls } = fakes();
  const list = deps.listFiles;
  deps.listFiles = (id, bucket) =>
    bucket === 'profile-photos' ? Promise.reject(new TypeError('network')) : list(id, bucket);
  const res = await handleDeleteAccount(request(), deps);
  assertEquals([res.status, await res.json()], [500, { error: 'try_again' }]);
  assertEquals(calls.deleted, []);
});
