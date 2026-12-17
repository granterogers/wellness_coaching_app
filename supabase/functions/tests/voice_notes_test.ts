// Integration: a voice note through the real Storage API (brief §8), against the local stack
// (seeded). Needs `supabase start` and `supabase db reset`. The storage policies rely on the row
// existing before the upload, so this checks that path end to end: row, upload, the coach's
// refusal (it plays through voice-note-url), then the file before the row on the way out.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const COACH = '11111111-1111-4111-8111-000000000001';
// Seeded, active, with health-data consent.
const CLIENT = '11111111-1111-4111-8111-000000000102';
// Another seeded client.
const OTHER_CLIENT = '11111111-1111-4111-8111-000000000101';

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

async function consent(token: string, granted: boolean) {
  const r = await rest(token, 'POST', 'consents', {
    user_id: CLIENT,
    client_generated_id: crypto.randomUUID(),
    kind: 'voice_notes',
    granted,
    policy_version: '2026-12',
  });
  assertEquals(r.status, 201, JSON.stringify(r.json));
}

Deno.test('a voice note through the Storage API', async (t) => {
  assert(ANON_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET');
  const client = await jwt(CLIENT, 'aal1');
  const coach = await jwt(COACH, 'aal2');
  const path = `${CLIENT}/${crypto.randomUUID()}.m4a`;
  const object = `${API}/storage/v1/object/voice-notes/${path}`;
  const audio = new Uint8Array(2048).fill(7);
  const upload = (token: string) =>
    fetch(object, { method: 'POST', headers: headers(token, { 'content-type': 'audio/mp4' }), body: audio });

  await consent(client, true);
  try {
    await t.step('a file without its row is refused', async () => {
      const res = await upload(client);
      await res.body?.cancel();
      assert(res.status >= 400 && res.status < 500, `status ${res.status}`);
    });

    const row = await rest(client, 'POST', 'voice_notes', {
      client_id: CLIENT,
      storage_path: path,
      duration_sec: 3,
      mime_type: 'audio/mp4',
      client_generated_id: crypto.randomUUID(),
    });
    assertEquals(row.status, 201, JSON.stringify(row.json));

    await t.step('with its row, the client uploads it', async () => {
      const res = await upload(client);
      assertEquals(res.status, 200, await res.text());
    });

    await t.step('uploading again to the same path is refused (no overwrite)', async () => {
      const res = await fetch(object, {
        method: 'POST',
        headers: headers(client, { 'content-type': 'audio/mp4', 'x-upsert': 'true' }),
        body: audio,
      });
      await res.body?.cancel();
      assert(res.status >= 400, `status ${res.status}`);
    });

    await t.step("the coach can't download it straight from Storage (voice-note-url signs it)", async () => {
      const res = await fetch(`${API}/storage/v1/object/authenticated/voice-notes/${path}`, {
        headers: headers(coach),
      });
      await res.body?.cancel();
      assert(res.status >= 400, `status ${res.status}`);
    });

    await t.step('a file never uploaded answers NoSuchKey; a refused token does not', async () => {
      // Download my data leaves out only the first (src/client/me/export.ts, isMissing).
      const missing = await fetch(
        `${API}/storage/v1/object/voice-notes/${CLIENT}/${crypto.randomUUID()}.m4a`,
        {
          headers: headers(client),
        },
      );
      assertEquals((await missing.json()).code, 'NoSuchKey');
      const refused = await fetch(object, {
        headers: { authorization: 'Bearer not-a-token', apikey: ANON_KEY },
      });
      const body = await refused.json();
      assert(refused.status >= 400 && body.code !== 'NoSuchKey', JSON.stringify(body));
    });

    await t.step('the client downloads their own file, as Download my data does', async () => {
      const own = await fetch(object, { headers: headers(client) });
      assertEquals(own.status, 200);
      assertEquals((await own.arrayBuffer()).byteLength, audio.byteLength);
      const other = await fetch(object, { headers: headers(await jwt(OTHER_CLIENT, 'aal1')) });
      await other.body?.cancel();
      assert(other.status >= 400, `another client got status ${other.status}`);
    });

    await t.step('the row stays while its file does; then both go', async () => {
      const early = await rest(client, 'DELETE', `voice_notes?storage_path=eq.${encodeURIComponent(path)}`);
      assertEquals(early.json, []);
      const res = await fetch(object, { method: 'DELETE', headers: headers(client) });
      assertEquals(res.status, 200, await res.text());
      const late = await rest(client, 'DELETE', `voice_notes?storage_path=eq.${encodeURIComponent(path)}`);
      assertEquals(late.json.length, 1);
    });
  } finally {
    await consent(client, false);
  }
});
