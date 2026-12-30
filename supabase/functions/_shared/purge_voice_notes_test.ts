import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  BATCH,
  BUDGET_MS,
  type DueNote,
  handlePurge,
  type OrphanFile,
  purge,
  type PurgeDeps,
  secretMatches,
  VIDEO_BUCKET,
} from './purge_voice_notes.ts';

const SECRET = 'a-shared-secret-of-at-least-thirty-two-characters';
const note = (id: number): DueNote => ({
  id,
  client_id: '00000000-0000-4000-8000-0000000000c1',
  storage_path: `00000000-0000-4000-8000-0000000000c1/${String(id).padStart(8, '0')}-0000-4000-8000-000000000000.m4a`,
});

/** A store of due notes; files and rows go as asked, and every step is recorded. */
function fakes(
  count: number,
  opts: { removeFails?: boolean; rowsStay?: boolean; clockStep?: number; orphans?: OrphanFile[] } = {},
) {
  let due = Array.from({ length: count }, (_, i) => note(i + 1));
  let orphans = [...(opts.orphans ?? [])];
  const calls: string[] = [];
  let clock = 0;
  const deps: PurgeDeps = {
    listDue: (max) => {
      calls.push(`list ${max}`);
      return Promise.resolve(due.slice(0, max));
    },
    listOrphans: (max) => {
      calls.push(`orphans ${max}`);
      return Promise.resolve(orphans.slice(0, max));
    },
    removeFiles: (paths, bucket) => {
      calls.push(`${bucket} ${paths.length}`);
      if (opts.removeFails) return Promise.reject(new Error('remove 503'));
      orphans = orphans.filter((o) => o.bucket !== bucket || !paths.includes(o.path));
      return Promise.resolve();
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
  assertEquals(await purge(f.deps), { removed: BATCH + 5, orphans: 0, more: false });
  assertEquals(f.calls, [
    `list ${BATCH}`,
    `voice-notes ${BATCH}`,
    `video-notes ${BATCH}`,
    `rows ${BATCH}`,
    `list ${BATCH}`,
    'voice-notes 5',
    'video-notes 5',
    'rows 5',
    `orphans ${BATCH}`,
  ]);
  assertEquals(f.left(), 0);
});

Deno.test('nothing due: one look, nothing removed', async () => {
  const f = fakes(0);
  assertEquals(await purge(f.deps), { removed: 0, orphans: 0, more: false });
  assertEquals(f.calls, [`list ${BATCH}`, `orphans ${BATCH}`]);
});

Deno.test('a Storage failure keeps every row for the next run', async () => {
  const f = fakes(3, { removeFails: true });
  await assertRejects(() => purge(f.deps), Error, 'remove 503');
  assertEquals(f.calls, [`list ${BATCH}`, 'voice-notes 3']);
  assertEquals(f.left(), 3);
});

Deno.test('rows that will not go stop the run instead of looping', async () => {
  const f = fakes(3, { rowsStay: true });
  await assertRejects(() => purge(f.deps), Error, 'rows not deleted');
  assertEquals(f.calls.length, 4);
});

Deno.test('stops starting batches once the time budget is spent, saying more are due', async () => {
  const f = fakes(BATCH * 3, { clockStep: BUDGET_MS });
  assertEquals(await purge(f.deps), { removed: BATCH, orphans: 0, more: true });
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
  assertEquals(await res.json(), { removed: 2, orphans: 0, more: false });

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

const orphan = (bucket: OrphanFile['bucket'], n: number): OrphanFile => ({
  bucket,
  path: `00000000-0000-4000-8000-0000000000c1/${String(n).padStart(8, '0')}-0000-4000-8000-000000000000.mp4`,
});

Deno.test('then files no note names go from their own bucket, batch by batch', async () => {
  const f = fakes(2, {
    orphans: [
      orphan('video-notes', 1),
      orphan('voice-notes', 2),
      ...Array.from({ length: BATCH }, (_, i) => orphan('video-notes', i + 3)),
    ],
  });
  assertEquals(await purge(f.deps), { removed: 2, orphans: BATCH + 2, more: false });
  assertEquals(f.calls, [
    `list ${BATCH}`,
    'voice-notes 2',
    'video-notes 2',
    'rows 2',
    `orphans ${BATCH}`,
    'voice-notes 1',
    `video-notes ${BATCH - 1}`,
    `orphans ${BATCH}`,
    'video-notes 2',
  ]);
});

Deno.test('a Storage failure on an orphan stops the run; the due notes already went', async () => {
  const f = fakes(0, { orphans: [orphan('video-notes', 1)], removeFails: true });
  await assertRejects(() => purge(f.deps), Error, 'remove 503');
  assertEquals(f.calls, [`list ${BATCH}`, `orphans ${BATCH}`, 'video-notes 1']);
});

Deno.test('no orphan sweep once the time budget is spent', async () => {
  const f = fakes(BATCH, { clockStep: BUDGET_MS, orphans: [orphan('video-notes', 1)] });
  assertEquals(await purge(f.deps), { removed: BATCH, orphans: 0, more: true });
  assertEquals(f.calls.includes(`orphans ${BATCH}`), false);
});

Deno.test('an orphan named in any other bucket is never touched', async () => {
  const stray = { bucket: 'practice-audio', path: 'c0/x.m4a' } as unknown as OrphanFile;
  const f = fakes(0, { orphans: [stray, orphan('video-notes', 1)] });
  assertEquals(await purge(f.deps), { removed: 0, orphans: 1, more: false });
  assertEquals(f.calls, [`list ${BATCH}`, `orphans ${BATCH}`, 'video-notes 1']);
});

Deno.test(
  'a profile photo no profile names goes from the profile-photos bucket, with the notes',
  async () => {
    const f = fakes(0, {
      orphans: [orphan('voice-notes', 1), orphan('profile-photos', 2), orphan('profile-photos', 3)],
    });
    assertEquals(await purge(f.deps), { removed: 0, orphans: 3, more: false });
    assertEquals(f.calls, [`list ${BATCH}`, `orphans ${BATCH}`, 'voice-notes 1', 'profile-photos 2']);
  },
);

Deno.test('due notes are removed from the note buckets only, never from profile photos', async () => {
  const f = fakes(1);
  await purge(f.deps);
  assertEquals(
    f.calls.filter((c) => c.startsWith('profile-photos')),
    [],
  );
});

// Demo videos no practice names (DECISIONS 2026-12-29), after the person's files.
const video = (n: number) =>
  `00000000-0000-4000-8000-0000000000c1/${String(n).padStart(8, '0')}-0000-4000-8000-000000000000.mp4`;

/** `fakes`, with a list of demo videos no practice names that removing empties. */
function withVideos(f: ReturnType<typeof fakes>, list: string[]) {
  let videos = [...list];
  const remove = f.deps.removeFiles;
  f.deps.listVideoOrphans = (max) => {
    f.calls.push(`videos ${max}`);
    return Promise.resolve(videos.slice(0, max));
  };
  f.deps.removeFiles = async (paths, bucket) => {
    await remove(paths, bucket);
    if (bucket === VIDEO_BUCKET) videos = videos.filter((v) => !paths.includes(v));
  };
  return { ...f, videosLeft: () => videos.length };
}

Deno.test('demo videos no practice names go from practice-video, after the notes and photos', async () => {
  const f = withVideos(fakes(1, { orphans: [orphan('profile-photos', 1)] }), [video(1), video(2)]);
  assertEquals(await purge(f.deps), { removed: 1, orphans: 3, more: false });
  assertEquals(f.calls, [
    `list ${BATCH}`,
    'voice-notes 1',
    'video-notes 1',
    'rows 1',
    `orphans ${BATCH}`,
    'profile-photos 1',
    `videos ${BATCH}`,
    `${VIDEO_BUCKET} 2`,
  ]);
  assertEquals(f.videosLeft(), 0);
});

Deno.test('demo videos go batch by batch', async () => {
  const f = withVideos(
    fakes(0),
    Array.from({ length: BATCH + 3 }, (_, i) => video(i + 1)),
  );
  assertEquals(await purge(f.deps), { removed: 0, orphans: BATCH + 3, more: false });
  assertEquals(f.calls, [
    `list ${BATCH}`,
    `orphans ${BATCH}`,
    `videos ${BATCH}`,
    `${VIDEO_BUCKET} ${BATCH}`,
    `videos ${BATCH}`,
    `${VIDEO_BUCKET} 3`,
  ]);
});

Deno.test(
  "only a demo video's name is ever removed from practice-video, whatever the list says",
  async () => {
    const f = withVideos(fakes(0), [
      '../secrets.txt',
      video(1).replace('.mp4', '.mp3'),
      `${video(1)}/../x.mp4`,
      video(2),
    ]);
    assertEquals(await purge(f.deps), { removed: 0, orphans: 1, more: false });
    assertEquals(f.calls, [`list ${BATCH}`, `orphans ${BATCH}`, `videos ${BATCH}`, `${VIDEO_BUCKET} 1`]);
  },
);

Deno.test('no video sweep once the time budget is spent', async () => {
  const f = withVideos(fakes(0, { clockStep: BUDGET_MS }), [video(1)]);
  assertEquals(await purge(f.deps), { removed: 0, orphans: 0, more: true });
  assertEquals(f.calls.includes(`videos ${BATCH}`), false);
});

Deno.test('a Storage failure on a video stops the run', async () => {
  const f = withVideos(fakes(0, { removeFails: true }), [video(1)]);
  await assertRejects(() => purge(f.deps), Error, 'remove 503');
});
