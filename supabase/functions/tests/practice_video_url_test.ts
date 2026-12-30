// Integration: a client watches a practice's demo video through practice-audio-url (`"kind":
// "video"`, DECISIONS 2026-12-29), against the local stack (seeded) with `supabase functions serve
// --env-file supabase/functions/test.env`. Nobody but the coach reads the file straight from
// Storage; the function signs one for at most 600 s, and only for someone Postgres says may read the
// practice. The coach's room counts what Storage recorded of the upload.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const FUNCTION = `${API}/functions/v1/practice-audio-url`;

const COACH = '11111111-1111-4111-8111-000000000001';
// Seeded: Ana follows a published programme of this coach's; the other has no coach.
const CLIENT = '11111111-1111-4111-8111-000000000101';

function headers(token: string, extra: Record<string, string> = {}) {
  return { authorization: `Bearer ${token}`, apikey: ANON_KEY, ...extra };
}

async function rest(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}/rest/v1/${path}`, {
    method,
    headers: headers(token, { 'content-type': 'application/json', prefer: 'return=representation' }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function watch(token: string, practiceId: unknown) {
  const res = await fetch(FUNCTION, {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify({ practice_id: practiceId, kind: 'video' }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

Deno.test('a client watches a demo video through a URL the function signs', async (t) => {
  assert(ANON_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET');
  const client = await jwt(CLIENT, 'aal1');
  const coach = await jwt(COACH, 'aal2');
  const stranger = await jwt('11111111-1111-4111-8111-000000000199', 'aal1');

  // A practice in Ana's programme, as she reads it.
  const mine = await rest(client, 'GET', 'practices?select=id,video_path&type=neq.supplement&limit=1');
  assertEquals(mine.status, 200, JSON.stringify(mine.json));
  const practice = mine.json[0].id as string;
  const before = mine.json[0].video_path as string | null;
  const path = `${COACH}/${crypto.randomUUID()}.mp4`;
  const object = (p: string) => `${API}/storage/v1/object/practice-video/${p}`;
  const space = async () => {
    const r = await rest(coach, 'POST', 'rpc/practice_video_space', {});
    assertEquals(r.status, 200, JSON.stringify(r.json));
    return r.json as {
      used_bytes: number;
      cap_bytes: number;
      all_used_bytes: number;
      all_cap_bytes: number;
    };
  };
  let used = 0;

  try {
    await t.step('none yet: the function says so', async () => {
      const r = await rest(coach, 'PATCH', `practices?id=eq.${practice}`, { video_path: null });
      assertEquals(r.status, 200, JSON.stringify(r.json));
      assertEquals((await watch(client, practice)).status, 404);
    });

    await t.step('the coach uploads one to their folder and sets it on the practice', async () => {
      used = (await space()).used_bytes;
      const up = await fetch(object(path), {
        method: 'POST',
        headers: headers(coach, { 'content-type': 'video/mp4' }),
        body: new Uint8Array(4096).fill(7),
      });
      assertEquals(up.status, 200, await up.text());
      const r = await rest(coach, 'PATCH', `practices?id=eq.${practice}`, { video_path: path });
      assertEquals(r.status, 200, JSON.stringify(r.json));
    });

    await t.step('the room counts the file as Storage recorded it', async () => {
      const now = await space();
      assertEquals(now.used_bytes - used, 4096);
      assertEquals(now.cap_bytes, 524_288_000);
      // Every bucket's figure is in whole MiB, so no one upload shows to the byte.
      assertEquals(now.all_used_bytes % 1_048_576, 0);
      assertEquals(now.all_cap_bytes, 891_289_600);
    });

    await t.step('nothing but an MP4 goes in, and a client uploads nothing', async () => {
      const picture = await fetch(object(`${COACH}/${crypto.randomUUID()}.mp4`), {
        method: 'POST',
        headers: headers(coach, { 'content-type': 'image/jpeg' }),
        body: new Uint8Array(64).fill(1),
      });
      await picture.body?.cancel();
      assert(picture.status >= 400, `a picture: ${picture.status}`);
      const theirs = await fetch(object(`${CLIENT}/${crypto.randomUUID()}.mp4`), {
        method: 'POST',
        headers: headers(client, { 'content-type': 'video/mp4' }),
        body: new Uint8Array(64).fill(1),
      });
      await theirs.body?.cancel();
      assert(theirs.status >= 400, `a client's upload: ${theirs.status}`);
    });

    await t.step("the client can't read it straight from Storage, nor sign it themselves", async () => {
      const get = await fetch(`${API}/storage/v1/object/authenticated/practice-video/${path}`, {
        headers: headers(client),
      });
      await get.body?.cancel();
      assert(get.status >= 400, `direct read: ${get.status}`);
      const sign = await fetch(`${API}/storage/v1/object/sign/practice-video/${path}`, {
        method: 'POST',
        headers: headers(client, { 'content-type': 'application/json' }),
        body: JSON.stringify({ expiresIn: 315_360_000 }),
      });
      await sign.body?.cancel();
      assert(sign.status >= 400, `own signature: ${sign.status}`);
    });

    await t.step('the function signs it for 600 s, and the file downloads', async () => {
      const r = await watch(client, practice);
      assertEquals(r.status, 200, JSON.stringify(r.json));
      assertEquals(r.json.expires_in, 600);
      assert(String(r.json.path).startsWith(`/storage/v1/object/sign/practice-video/${path}?token=`));
      const token = new URL(`${API}${r.json.path}`).searchParams.get('token') ?? '';
      const payload = token.split('.')[1] ?? '';
      const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
      assert(
        claims.exp - Math.floor(Date.now() / 1000) <= 600,
        `expires in ${claims.exp - Date.now() / 1000} s`,
      );
      const file = await fetch(`${API}${r.json.path}`);
      assertEquals(file.status, 200);
      assertEquals((await file.arrayBuffer()).byteLength, 4096);
    });

    await t.step('someone with no programme of it is refused', async () => {
      const r = await watch(stranger, practice);
      assertEquals([r.status, r.json], [403, { error: 'not_allowed' }]);
    });

    await t.step('no token: the gateway refuses', async () => {
      const res = await fetch(FUNCTION, { method: 'POST', body: JSON.stringify({ practice_id: practice }) });
      await res.body?.cancel();
      assertEquals(res.status, 401);
    });
  } finally {
    await rest(coach, 'PATCH', `practices?id=eq.${practice}`, { video_path: before });
    await fetch(`${API}/storage/v1/object/practice-video/${path}`, {
      method: 'DELETE',
      headers: headers(coach),
    });
  }
});
