// Integration: a client plays a practice's recording through practice-audio-url (DECISIONS
// 2026-12-26), against the local stack (seeded) with `supabase functions serve --env-file
// supabase/functions/test.env`. Nobody but the coach reads the file straight from Storage; the
// function signs one for at most 600 s, and only for someone Postgres says may read the practice.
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

async function hear(token: string, practiceId: unknown) {
  const res = await fetch(FUNCTION, {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify({ practice_id: practiceId }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

Deno.test('a client plays a recording through a URL the function signs', async (t) => {
  assert(ANON_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET');
  const client = await jwt(CLIENT, 'aal1');
  const coach = await jwt(COACH, 'aal2');
  const stranger = await jwt('11111111-1111-4111-8111-000000000199', 'aal1');

  // A practice in Ana's programme, as she reads it.
  const mine = await rest(client, 'GET', 'practices?select=id,audio_path&type=neq.supplement&limit=1');
  assertEquals(mine.status, 200, JSON.stringify(mine.json));
  const practice = mine.json[0].id as string;
  const before = mine.json[0].audio_path as string | null;
  const path = `${COACH}/${crypto.randomUUID()}.mp3`;
  const object = (p: string) => `${API}/storage/v1/object/practice-audio/${p}`;

  try {
    await t.step('none yet: the function says so', async () => {
      const r = await rest(coach, 'PATCH', `practices?id=eq.${practice}`, { audio_path: null });
      assertEquals(r.status, 200, JSON.stringify(r.json));
      assertEquals((await hear(client, practice)).status, 404);
    });

    await t.step('the coach uploads one to their folder and sets it on the practice', async () => {
      const up = await fetch(object(path), {
        method: 'POST',
        headers: headers(coach, { 'content-type': 'audio/mpeg' }),
        body: new Uint8Array(4096).fill(7),
      });
      assertEquals(up.status, 200, await up.text());
      const r = await rest(coach, 'PATCH', `practices?id=eq.${practice}`, { audio_path: path });
      assertEquals(r.status, 200, JSON.stringify(r.json));
    });

    await t.step("the client can't read it straight from Storage, nor sign it themselves", async () => {
      const get = await fetch(`${API}/storage/v1/object/authenticated/practice-audio/${path}`, {
        headers: headers(client),
      });
      await get.body?.cancel();
      assert(get.status >= 400, `direct read: ${get.status}`);
      const sign = await fetch(`${API}/storage/v1/object/sign/practice-audio/${path}`, {
        method: 'POST',
        headers: headers(client, { 'content-type': 'application/json' }),
        body: JSON.stringify({ expiresIn: 315_360_000 }),
      });
      await sign.body?.cancel();
      assert(sign.status >= 400, `own signature: ${sign.status}`);
    });

    await t.step('the function signs it for 600 s, and the file downloads', async () => {
      const r = await hear(client, practice);
      assertEquals(r.status, 200, JSON.stringify(r.json));
      assertEquals(r.json.expires_in, 600);
      assert(String(r.json.path).startsWith(`/storage/v1/object/sign/practice-audio/${path}?token=`));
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
      const r = await hear(stranger, practice);
      assertEquals([r.status, r.json], [403, { error: 'not_allowed' }]);
    });

    await t.step('no token: the gateway refuses', async () => {
      const res = await fetch(FUNCTION, { method: 'POST', body: JSON.stringify({ practice_id: practice }) });
      await res.body?.cancel();
      assertEquals(res.status, 401);
    });
  } finally {
    await rest(coach, 'PATCH', `practices?id=eq.${practice}`, { audio_path: before });
    await fetch(`${API}/storage/v1/object/practice-audio/${path}`, {
      method: 'DELETE',
      headers: headers(coach),
    });
  }
});
