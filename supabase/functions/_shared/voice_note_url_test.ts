import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { handleVoiceNoteUrl, MAX_EXPIRY_S, type PlayDeps } from './voice_note_url.ts';

const ORIGIN = 'https://app.example.test';
const FILE = '00000000-0000-4000-8000-0000000000a1/00000000-0000-4000-8000-000000000071.m4a';

function fakes(path: string | null | 'refused' | 'unauthorised' = FILE, signed?: string) {
  const calls = { asked: [] as number[], signed: [] as [string, number][] };
  const deps: PlayDeps = {
    pathFor: (id) => {
      calls.asked.push(id);
      return Promise.resolve(path);
    },
    sign: (p, s) => {
      calls.signed.push([p, s]);
      return Promise.resolve(signed ?? `/object/sign/voice-notes/${p}?token=abc`);
    },
    allowedOrigins: [ORIGIN],
  };
  return { deps, calls };
}

const post = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) =>
  new Request('https://fn.example.test/voice-note-url', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

Deno.test('signs the file Postgres names, for at most 600 s, as a path on the project URL', async () => {
  const { deps, calls } = fakes();
  const res = await handleVoiceNoteUrl(post({ note_id: 71 }), deps);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {
    path: `/storage/v1/object/sign/voice-notes/${FILE}?token=abc`,
    expires_in: MAX_EXPIRY_S,
  });
  assertEquals(calls.asked, [71]);
  assertEquals(calls.signed, [[FILE, 600]]);
  assertEquals(res.headers.get('access-control-allow-origin'), ORIGIN);
  assertEquals(res.headers.get('cache-control'), 'no-store');
});

Deno.test('a note the coach may not hear is refused, and nothing is signed', async () => {
  const { deps, calls } = fakes('refused');
  const res = await handleVoiceNoteUrl(post({ note_id: 71 }), deps);
  assertEquals([res.status, await res.json()], [403, { error: 'not_allowed' }]);
  assertEquals(calls.signed, []);
});

Deno.test('a note whose upload has not landed says so', async () => {
  const { deps, calls } = fakes(null);
  const res = await handleVoiceNoteUrl(post({ note_id: 71 }), deps);
  assertEquals([res.status, await res.json()], [404, { error: 'not_uploaded' }]);
  assertEquals(calls.signed, []);
});

Deno.test('a token Postgres refuses is unauthorised', async () => {
  const { deps } = fakes('unauthorised');
  const res = await handleVoiceNoteUrl(post({ note_id: 71 }), deps);
  assertEquals([res.status, await res.json()], [401, { error: 'unauthorised' }]);
});

Deno.test('no bearer token, a bad body or another method: refused before asking', async () => {
  const { deps, calls } = fakes();
  for (const [req, status] of [
    [post({ note_id: 71 }, {}), 401],
    [post({ note_id: 71 }, { authorization: 'Basic x' }), 401],
    [post('not json'), 400],
    [post({}), 400],
    [post({ note_id: '71' }), 400],
    [post({ note_id: 1.5 }), 400],
    [post({ note_id: 0 }), 400],
    [post({ note_id: Number.MAX_SAFE_INTEGER + 2 }), 400],
    [new Request('https://fn.example.test/voice-note-url', { headers: { authorization: 'Bearer t' } }), 405],
  ] as const) {
    const res = await handleVoiceNoteUrl(req, deps);
    await res.body?.cancel();
    assertEquals(res.status, status);
  }
  assertEquals(calls.asked, []);
  const pre = await handleVoiceNoteUrl(
    new Request('https://fn.example.test/voice-note-url', { method: 'OPTIONS', headers: { origin: ORIGIN } }),
    deps,
  );
  assertEquals(pre.status, 204);
  assertEquals(pre.headers.get('access-control-allow-origin'), ORIGIN);
});

Deno.test('signs nothing but a voice-note file, whatever comes back', async () => {
  for (const path of ['../secrets.txt', 'other-bucket/x.m4a', `${FILE}/../../x.m4a`, `${FILE}.exe`]) {
    const { deps, calls } = fakes(path);
    await assertRejects(() => handleVoiceNoteUrl(post({ note_id: 71 }), deps));
    assertEquals(calls.signed, []);
  }
  const { deps } = fakes(FILE, '/object/sign/other/x?token=abc');
  await assertRejects(() => handleVoiceNoteUrl(post({ note_id: 71 }), deps));
});

Deno.test('signs a video note in its own bucket (an .mp4 or WebM file)', async () => {
  for (const ext of ['mp4', 'webm']) {
    const video = FILE.replace('.m4a', `.${ext}`);
    const signed: [string, number, string][] = [];
    const deps: PlayDeps = {
      pathFor: () => Promise.resolve({ bucket: 'video-notes', path: video }),
      sign: (p, s, b) => {
        signed.push([p, s, b]);
        return Promise.resolve(`/object/sign/${b}/${p}?token=abc`);
      },
      allowedOrigins: [ORIGIN],
    };
    const res = await handleVoiceNoteUrl(post({ note_id: 72 }), deps);
    assertEquals(res.status, 200);
    assertEquals((await res.json()).path, `/storage/v1/object/sign/video-notes/${video}?token=abc`);
    assertEquals(signed, [[video, 600, 'video-notes']]);
  }
});

Deno.test('signs a file only in a bucket that takes its kind, and only that bucket answers', async () => {
  const video = FILE.replace('.m4a', '.mp4');
  for (const found of [
    { bucket: 'voice-notes', path: video },
    { bucket: 'video-notes', path: FILE },
    { bucket: 'video-notes', path: FILE.replace('.m4a', '.mov') },
    { bucket: 'practice-audio', path: FILE },
    { bucket: 'constructor', path: video },
  ]) {
    let signed = 0;
    const deps: PlayDeps = {
      pathFor: () => Promise.resolve(found as never),
      sign: () => {
        signed++;
        return Promise.resolve('/object/sign/video-notes/x?token=abc');
      },
      allowedOrigins: [ORIGIN],
    };
    await assertRejects(() => handleVoiceNoteUrl(post({ note_id: 72 }), deps));
    assertEquals(signed, 0);
  }
  const deps: PlayDeps = {
    pathFor: () => Promise.resolve({ bucket: 'video-notes', path: video }),
    sign: (p) => Promise.resolve(`/object/sign/voice-notes/${p}?token=abc`),
    allowedOrigins: [ORIGIN],
  };
  await assertRejects(() => handleVoiceNoteUrl(post({ note_id: 72 }), deps));
});

Deno.test(
  'each note signed is counted for the download estimate, in its bucket; refusals and failures are not',
  async () => {
    const counted: [string, string][] = [];
    const onSigned = (bucket: string, path: string) => {
      counted.push([bucket, path]);
    };
    await handleVoiceNoteUrl(post({ note_id: 1 }), { ...fakes().deps, onSigned });
    const VIDEO = '00000000-0000-4000-8000-0000000000a1/00000000-0000-4000-8000-000000000072.mp4';
    const video = fakes(null, `/object/sign/video-notes/${VIDEO}?token=abc`);
    video.deps.pathFor = () => Promise.resolve({ bucket: 'video-notes', path: VIDEO });
    await handleVoiceNoteUrl(post({ note_id: 2 }), { ...video.deps, onSigned });
    assertEquals(counted, [
      ['voice-notes', FILE],
      ['video-notes', VIDEO],
    ]);
    for (const answer of ['refused', null, 'unauthorised'] as const) {
      await handleVoiceNoteUrl(post({ note_id: 3 }), { ...fakes(answer).deps, onSigned });
    }
    const broken = fakes();
    broken.deps.sign = () => Promise.reject(new Error('down'));
    await assertRejects(() => handleVoiceNoteUrl(post({ note_id: 4 }), { ...broken.deps, onSigned }));
    assertEquals(counted.length, 2);
  },
);

Deno.test('a count that throws never fails the answer', async () => {
  const res = await handleVoiceNoteUrl(post({ note_id: 1 }), {
    ...fakes().deps,
    onSigned: () => {
      throw new Error('count failed');
    },
  });
  assertEquals(res.status, 200);
});
