// Integration: what the Storage API's copy does with a file's type (DECISIONS 2026-12-29, "Practice
// demo videos"), against the local stack (seeded). A copy runs only the destination's insert policy,
// not the bucket's allowed types, and with `copyMetadata: false` it takes whatever type it is given,
// whatever the bytes are. So a type in an insert policy is only a label: what keeps another person's
// file out of the coach's buckets is the folder, as only the coach reads their own files and a copy
// is made only from a file the caller may read. This pins that, so a Storage change that starts
// checking types shows up here, and a policy that leaned on the label would be seen to be wrong.
import { assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const COACH = '11111111-1111-4111-8111-000000000001';

function headers(token: string, extra: Record<string, string> = {}) {
  return { authorization: `Bearer ${token}`, apikey: ANON_KEY, ...extra };
}

async function copy(token: string, from: [string, string], to: [string, string], mimetype: string) {
  const res = await fetch(`${API}/storage/v1/object/copy`, {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify({
      bucketId: from[0],
      sourceKey: from[1],
      destinationBucket: to[0],
      destinationKey: to[1],
      copyMetadata: false,
      metadata: { mimetype },
    }),
  });
  return { status: res.status, text: await res.text() };
}

async function typeOf(token: string, bucket: string, path: string) {
  const res = await fetch(`${API}/storage/v1/object/info/authenticated/${bucket}/${path}`, {
    headers: headers(token),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, type: (json?.content_type ?? null) as string | null };
}

Deno.test(
  "a copy's type is the caller's to choose, and the bucket's allowed types aren't checked",
  async (t) => {
    const coach = await jwt(COACH, 'aal2');
    const video = `${COACH}/${crypto.randomUUID()}.mp4`;
    const asRecording = `${COACH}/${crypto.randomUUID()}.m4a`;
    const recording = `${COACH}/${crypto.randomUUID()}.m4a`;
    const asVideo = `${COACH}/${crypto.randomUUID()}.mp4`;
    try {
      await t.step('a demo video, copied into the recordings as audio, is labelled audio', async () => {
        const up = await fetch(`${API}/storage/v1/object/practice-video/${video}`, {
          method: 'POST',
          headers: headers(coach, { 'content-type': 'video/mp4' }),
          body: new Uint8Array(2048).fill(3),
        });
        assertEquals(up.status, 200, await up.text());
        const r = await copy(coach, ['practice-video', video], ['practice-audio', asRecording], 'audio/mp4');
        assertEquals(r.status, 200, r.text);
        assertEquals(await typeOf(coach, 'practice-audio', asRecording), { status: 200, type: 'audio/mp4' });
      });

      await t.step('a recording, copied into the demo videos as video, is labelled video', async () => {
        const up = await fetch(`${API}/storage/v1/object/practice-audio/${recording}`, {
          method: 'POST',
          headers: headers(coach, { 'content-type': 'audio/mp4' }),
          body: new Uint8Array(2048).fill(4),
        });
        assertEquals(up.status, 200, await up.text());
        const r = await copy(coach, ['practice-audio', recording], ['practice-video', asVideo], 'video/mp4');
        assertEquals(r.status, 200, r.text);
        assertEquals(await typeOf(coach, 'practice-video', asVideo), { status: 200, type: 'video/mp4' });
      });
    } finally {
      for (const [bucket, paths] of [
        ['practice-video', [video, asVideo]],
        ['practice-audio', [asRecording, recording]],
      ] as const) {
        const res = await fetch(`${API}/storage/v1/object/${bucket}`, {
          method: 'DELETE',
          headers: headers(coach, { 'content-type': 'application/json' }),
          body: JSON.stringify({ prefixes: paths }),
        });
        await res.body?.cancel();
      }
    }
  },
);
