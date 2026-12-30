import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { handlePracticeAudioUrl, type HearDeps, MAX_EXPIRY_S } from './practice_audio_url.ts';

const ORIGIN = 'https://app.example.test';
const FILE = '00000000-0000-4000-8000-0000000000c1/00000000-0000-4000-8000-000000000071.mp3';
const ID = '00000000-0000-4000-8000-0000000000f1';

function fakes(path: string | null | 'refused' | 'unauthorised' = FILE, signed?: string) {
  const calls = { asked: [] as string[], signed: [] as [string, number][] };
  const deps: HearDeps = {
    pathFor: (id) => {
      calls.asked.push(id);
      return Promise.resolve(path);
    },
    sign: (p, s) => {
      calls.signed.push([p, s]);
      return Promise.resolve(signed ?? `/object/sign/practice-audio/${p}?token=abc`);
    },
    allowedOrigins: [ORIGIN],
  };
  return { deps, calls };
}

const post = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) =>
  new Request('https://fn.example.test/practice-audio-url', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

Deno.test('signs the file Postgres names, for at most 600 s, as a path on the project URL', async () => {
  const { deps, calls } = fakes();
  const res = await handlePracticeAudioUrl(post({ practice_id: ID }), deps);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {
    path: `/storage/v1/object/sign/practice-audio/${FILE}?token=abc`,
    expires_in: MAX_EXPIRY_S,
  });
  assertEquals(calls.asked, [ID]);
  assertEquals(calls.signed, [[FILE, 600]]);
  assertEquals(res.headers.get('access-control-allow-origin'), ORIGIN);
  assertEquals(res.headers.get('cache-control'), 'no-store');
});

Deno.test('a practice the caller may not read is refused, and nothing is signed', async () => {
  const { deps, calls } = fakes('refused');
  const res = await handlePracticeAudioUrl(post({ practice_id: ID }), deps);
  assertEquals([res.status, await res.json()], [403, { error: 'not_allowed' }]);
  assertEquals(calls.signed, []);
});

Deno.test('a practice with no recording says so', async () => {
  const { deps, calls } = fakes(null);
  const res = await handlePracticeAudioUrl(post({ practice_id: ID }), deps);
  assertEquals([res.status, await res.json()], [404, { error: 'no_recording' }]);
  assertEquals(calls.signed, []);
});

Deno.test('a token Postgres refuses is unauthorised', async () => {
  const { deps } = fakes('unauthorised');
  const res = await handlePracticeAudioUrl(post({ practice_id: ID }), deps);
  assertEquals([res.status, await res.json()], [401, { error: 'unauthorised' }]);
});

Deno.test('no bearer token, a bad body or another method: refused before asking', async () => {
  const { deps, calls } = fakes();
  for (const [req, status] of [
    [post({ practice_id: ID }, {}), 401],
    [post({ practice_id: ID }, { authorization: 'Basic x' }), 401],
    [post('not json'), 400],
    [post({}), 400],
    [post({ practice_id: 71 }), 400],
    [post({ practice_id: 'not-a-uuid' }), 400],
    [post({ practice_id: ID.toUpperCase() }), 400],
    [post({ practice_id: `${ID}/../x` }), 400],
    [
      new Request('https://fn.example.test/practice-audio-url', { headers: { authorization: 'Bearer t' } }),
      405,
    ],
  ] as const) {
    const res = await handlePracticeAudioUrl(req, deps);
    await res.body?.cancel();
    assertEquals(res.status, status);
  }
  assertEquals(calls.asked, []);
  const pre = await handlePracticeAudioUrl(
    new Request('https://fn.example.test/practice-audio-url', {
      method: 'OPTIONS',
      headers: { origin: ORIGIN },
    }),
    deps,
  );
  assertEquals(pre.status, 204);
  assertEquals(pre.headers.get('access-control-allow-origin'), ORIGIN);
});

Deno.test('signs nothing but a recording, whatever comes back', async () => {
  for (const path of [
    '../secrets.txt',
    'other-bucket/x.m4a',
    FILE.replace('.mp3', '.exe'),
    `${FILE}/../../x.m4a`,
    `${FILE}.exe`,
  ]) {
    const { deps, calls } = fakes(path);
    await assertRejects(() => handlePracticeAudioUrl(post({ practice_id: ID }), deps));
    assertEquals(calls.signed, []);
  }
  const { deps } = fakes(FILE, '/object/sign/other/x?token=abc');
  await assertRejects(() => handlePracticeAudioUrl(post({ practice_id: ID }), deps));
});

// Demo videos (DECISIONS 2026-12-29): the same function, asked for `"kind": "video"`.
const VIDEO = '00000000-0000-4000-8000-0000000000c1/00000000-0000-4000-8000-000000000072.mp4';

function videoFakes(path: string | null | 'refused' | 'unauthorised' = VIDEO, signed?: string) {
  const calls = { asked: [] as [string, string][], signed: [] as [string, number, string][] };
  const deps: HearDeps = {
    pathFor: (id, kind) => {
      calls.asked.push([id, kind]);
      return Promise.resolve(path);
    },
    sign: (p, s, bucket) => {
      calls.signed.push([p, s, bucket]);
      return Promise.resolve(signed ?? `/object/sign/${bucket}/${p}?token=abc`);
    },
    allowedOrigins: [ORIGIN],
  };
  return { deps, calls };
}

Deno.test('a demo video: asks Postgres for the video and signs it in its own bucket, for 600 s', async () => {
  const { deps, calls } = videoFakes();
  const res = await handlePracticeAudioUrl(post({ practice_id: ID, kind: 'video' }), deps);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {
    path: `/storage/v1/object/sign/practice-video/${VIDEO}?token=abc`,
    expires_in: MAX_EXPIRY_S,
  });
  assertEquals(calls.asked, [[ID, 'video']]);
  assertEquals(calls.signed, [[VIDEO, 600, 'practice-video']]);
  assertEquals(res.headers.get('cache-control'), 'no-store');
});

Deno.test('no kind, or kind audio, is still the recording', async () => {
  for (const body of [{ practice_id: ID }, { practice_id: ID, kind: 'audio' }]) {
    const { deps, calls } = videoFakes(FILE);
    const res = await handlePracticeAudioUrl(post(body), deps);
    assertEquals(res.status, 200);
    assertEquals((await res.json()).path, `/storage/v1/object/sign/practice-audio/${FILE}?token=abc`);
    assertEquals(calls.asked, [[ID, 'audio']]);
    assertEquals(calls.signed, [[FILE, 600, 'practice-audio']]);
  }
});

Deno.test('a demo video: refused, none, or an unknown kind, and nothing is signed', async () => {
  for (const [path, status, error] of [
    ['refused', 403, 'not_allowed'],
    [null, 404, 'no_video'],
    ['unauthorised', 401, 'unauthorised'],
  ] as const) {
    const { deps, calls } = videoFakes(path);
    const res = await handlePracticeAudioUrl(post({ practice_id: ID, kind: 'video' }), deps);
    assertEquals([res.status, await res.json()], [status, { error }]);
    assertEquals(calls.signed, []);
  }
  for (const kind of ['poster', 'VIDEO', 5, null]) {
    const { deps, calls } = videoFakes();
    const res = await handlePracticeAudioUrl(post({ practice_id: ID, kind }), deps);
    assertEquals([res.status, await res.json()], [400, { error: 'invalid_request' }]);
    assertEquals(calls.asked, []);
  }
});

Deno.test('signs nothing but a demo video when a video is asked for, whatever comes back', async () => {
  for (const path of [
    FILE, // a recording is not a video
    VIDEO.replace('.mp4', '.jpg'),
    `${VIDEO}/../../x.mp4`,
    'other-bucket/x.mp4',
    `${VIDEO}.exe`,
  ]) {
    const { deps, calls } = videoFakes(path);
    await assertRejects(() => handlePracticeAudioUrl(post({ practice_id: ID, kind: 'video' }), deps));
    assertEquals(calls.signed, []);
  }
  // Signed in another bucket than the video's: refused.
  const { deps } = videoFakes(VIDEO, `/object/sign/practice-audio/${VIDEO}?token=abc`);
  await assertRejects(() => handlePracticeAudioUrl(post({ practice_id: ID, kind: 'video' }), deps));
});

Deno.test(
  'each file signed is counted for the download estimate, in its bucket; refusals and failures are not',
  async () => {
    const counted: [string, string][] = [];
    const onSigned = (bucket: string, path: string) => {
      counted.push([bucket, path]);
    };
    const audio = fakes();
    await handlePracticeAudioUrl(post({ practice_id: ID }), { ...audio.deps, onSigned });
    const VIDEO = '00000000-0000-4000-8000-0000000000c1/00000000-0000-4000-8000-000000000072.mp4';
    const video = fakes(VIDEO, `/object/sign/practice-video/${VIDEO}?token=abc`);
    await handlePracticeAudioUrl(post({ practice_id: ID, kind: 'video' }), { ...video.deps, onSigned });
    assertEquals(counted, [
      ['practice-audio', FILE],
      ['practice-video', VIDEO],
    ]);
    for (const answer of ['refused', null, 'unauthorised'] as const) {
      await handlePracticeAudioUrl(post({ practice_id: ID }), { ...fakes(answer).deps, onSigned });
    }
    const broken = fakes();
    broken.deps.sign = () => Promise.reject(new Error('down'));
    await assertRejects(() =>
      handlePracticeAudioUrl(post({ practice_id: ID }), { ...broken.deps, onSigned }),
    );
    const odd = fakes(FILE, '/object/sign/elsewhere/x?token=abc');
    await assertRejects(() => handlePracticeAudioUrl(post({ practice_id: ID }), { ...odd.deps, onSigned }));
    assertEquals(counted.length, 2);
  },
);

Deno.test('a count that throws never fails the answer', async () => {
  const { deps } = fakes();
  const res = await handlePracticeAudioUrl(post({ practice_id: ID }), {
    ...deps,
    onSigned: () => {
      throw new Error('count failed');
    },
  });
  assertEquals(res.status, 200);
});
