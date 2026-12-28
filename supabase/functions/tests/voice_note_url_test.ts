// Integration: the coach plays a voice note through voice-note-url (brief §10, §15), against the
// local stack (seeded) with `supabase functions serve --env-file supabase/functions/test.env`. The
// coach reads no file straight from Storage; the function signs one for at most 600 s, and only for
// a coach Postgres says may hear it.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const FUNCTION = `${API}/functions/v1/voice-note-url`;

const COACH = '11111111-1111-4111-8111-000000000001';
// Seeded, active, with health-data consent.
const CLIENT = '11111111-1111-4111-8111-000000000102';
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

async function note(token: string, path: string): Promise<number> {
  const row = await rest(token, 'POST', 'voice_notes', {
    client_id: CLIENT,
    storage_path: path,
    duration_sec: 3,
    mime_type: 'audio/mp4',
    client_generated_id: crypto.randomUUID(),
  });
  assertEquals(row.status, 201, JSON.stringify(row.json));
  return row.json[0].id as number;
}

async function play(token: string, noteId: unknown) {
  const res = await fetch(FUNCTION, {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify({ note_id: noteId }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

Deno.test('the coach plays a voice note through a URL the function signs', async (t) => {
  assert(ANON_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET');
  const client = await jwt(CLIENT, 'aal1');
  const coach = await jwt(COACH, 'aal2');
  const path = `${CLIENT}/${crypto.randomUUID()}.m4a`;
  const waiting = `${CLIENT}/${crypto.randomUUID()}.m4a`;
  const object = (p: string) => `${API}/storage/v1/object/voice-notes/${p}`;
  const audio = new Uint8Array(2048).fill(9);

  await consent(client, true);
  const sent = await note(client, path);
  const notUploaded = await note(client, waiting);
  try {
    const up = await fetch(object(path), {
      method: 'POST',
      headers: headers(client, { 'content-type': 'audio/mp4' }),
      body: audio,
    });
    assertEquals(up.status, 200, await up.text());

    await t.step('the coach (AAL2) gets a path that plays the file, for 600 s', async () => {
      const r = await play(coach, sent);
      assertEquals(r.status, 200, JSON.stringify(r.json));
      assertEquals(r.json.expires_in, 600);
      assert(
        String(r.json.path).startsWith(`/storage/v1/object/sign/voice-notes/${path}?token=`),
        r.json.path,
      );
      // The token says when it expires: no later than 600 s from now.
      const token = new URL(`${API}${r.json.path}`).searchParams.get('token') ?? '';
      const claims = JSON.parse(atob((token.split('.')[1] ?? '').replaceAll('-', '+').replaceAll('_', '/')));
      assert(
        claims.exp - Math.floor(Date.now() / 1000) <= 600,
        `expires in ${claims.exp - Date.now() / 1000} s`,
      );
      const file = await fetch(`${API}${r.json.path}`);
      assertEquals(file.status, 200);
      assertEquals((await file.arrayBuffer()).byteLength, audio.byteLength);
    });

    await t.step('but reads no file straight from Storage', async () => {
      const res = await fetch(`${API}/storage/v1/object/authenticated/voice-notes/${path}`, {
        headers: headers(coach),
      });
      await res.body?.cancel();
      assert(res.status >= 400, `status ${res.status}`);
    });

    await t.step('a note whose upload has not landed: not yet', async () => {
      assertEquals(await play(coach, notUploaded), { status: 404, json: { error: 'not_uploaded' } });
    });

    await t.step('the coach without TOTP, the client, another client: refused', async () => {
      for (const token of [await jwt(COACH, 'aal1'), client, await jwt(OTHER_CLIENT, 'aal1')]) {
        assertEquals(await play(token, sent), { status: 403, json: { error: 'not_allowed' } });
      }
      assertEquals(await play(coach, 999_999_999), { status: 403, json: { error: 'not_allowed' } });
    });

    await t.step('a bad request or no token is refused', async () => {
      assertEquals((await play(coach, 'x')).status, 400);
      const res = await fetch(FUNCTION, { method: 'POST', headers: { apikey: ANON_KEY }, body: '{}' });
      await res.body?.cancel();
      assertEquals(res.status, 401);
    });

    await t.step('after voice-note consent is withdrawn, nothing to play', async () => {
      await consent(client, false);
      assertEquals(await play(coach, sent), { status: 403, json: { error: 'not_allowed' } });
    });
  } finally {
    // The file, then the rows (a row stays while its file does).
    const res = await fetch(object(path), { method: 'DELETE', headers: headers(client) });
    await res.body?.cancel();
    await rest(client, 'DELETE', `voice_notes?id=in.(${sent},${notUploaded})`);
    await consent(client, false);
  }
});

Deno.test('the coach watches a video note through a URL the function signs in video-notes', async () => {
  assert(ANON_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET');
  const client = await jwt(CLIENT, 'aal1');
  const coach = await jwt(COACH, 'aal2');
  const path = `${CLIENT}/${crypto.randomUUID()}.mp4`;
  const object = `${API}/storage/v1/object/video-notes/${path}`;
  const video = new Uint8Array(4096).fill(5);
  const videoConsent = async (granted: boolean) => {
    const r = await rest(client, 'POST', 'consents', {
      user_id: CLIENT,
      client_generated_id: crypto.randomUUID(),
      kind: 'video_notes',
      granted,
      policy_version: '2026-12',
    });
    assertEquals(r.status, 201, JSON.stringify(r.json));
  };
  await videoConsent(true);
  const row = await rest(client, 'POST', 'voice_notes', {
    client_id: CLIENT,
    storage_path: path,
    duration_sec: 12,
    mime_type: 'video/mp4',
    client_generated_id: crypto.randomUUID(),
  });
  assertEquals(row.status, 201, JSON.stringify(row.json));
  const id = row.json[0].id as number;
  try {
    const up = await fetch(object, {
      method: 'POST',
      headers: headers(client, { 'content-type': 'video/mp4' }),
      body: video,
    });
    assertEquals(up.status, 200, await up.text());
    const r = await play(coach, id);
    assertEquals(r.status, 200, JSON.stringify(r.json));
    assert(String(r.json.path).startsWith(`/storage/v1/object/sign/video-notes/${path}?token=`), r.json.path);
    const file = await fetch(`${API}${r.json.path}`);
    assertEquals(file.status, 200);
    assertEquals((await file.arrayBuffer()).byteLength, video.byteLength);
    await videoConsent(false);
    assertEquals(await play(coach, id), { status: 403, json: { error: 'not_allowed' } });
  } finally {
    const res = await fetch(object, { method: 'DELETE', headers: headers(client) });
    await res.body?.cancel();
    await rest(client, 'DELETE', `voice_notes?id=eq.${id}`);
    await videoConsent(false);
  }
});
