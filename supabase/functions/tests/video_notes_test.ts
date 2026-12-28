// Integration: a video note through the real Storage API (DECISIONS 2026-12-28), against the local
// stack (seeded). Needs `supabase start` and `supabase db reset`. Checks what only the real Storage
// decides: that the video-notes bucket takes a video up to 3 MiB and no more and voice-notes takes
// none, sent with the bare container type as the app sends every recording (the row keeps the codecs
// the recorder reported); that the row's kind decides the file's; and that the coach still reads no
// file straight from Storage.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const COACH = '11111111-1111-4111-8111-000000000001';
// Seeded, active, with health-data consent.
const CLIENT = '11111111-1111-4111-8111-000000000102';
const MIB = 1024 * 1024;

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
    kind: 'video_notes',
    granted,
    policy_version: '2026-12',
  });
  assertEquals(r.status, 201, JSON.stringify(r.json));
}

async function row(token: string, path: string, mime: string) {
  const r = await rest(token, 'POST', 'voice_notes', {
    client_id: CLIENT,
    storage_path: path,
    duration_sec: 12,
    mime_type: mime,
    client_generated_id: crypto.randomUUID(),
  });
  assertEquals(r.status, 201, JSON.stringify(r.json));
}

const upload = (token: string, path: string, type: string, size: number, bucket = 'video-notes') =>
  fetch(`${API}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST',
    headers: headers(token, { 'content-type': type }),
    body: new Uint8Array(size).fill(7),
  });

Deno.test('a video note through the Storage API', async (t) => {
  assert(ANON_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET');
  const client = await jwt(CLIENT, 'aal1');
  const coach = await jwt(COACH, 'aal2');
  const webm = `${CLIENT}/${crypto.randomUUID()}.webm`;
  const mp4 = `${CLIENT}/${crypto.randomUUID()}.mp4`;
  const big = `${CLIENT}/${crypto.randomUUID()}.mp4`;
  const paths = [webm, mp4, big];

  await consent(client, true);
  try {
    await row(client, webm, 'video/webm;codecs=vp8,opus');
    await row(client, mp4, 'video/mp4');
    // The third video today: the daily cap is three.
    await row(client, big, 'video/mp4');

    await t.step('a WebM video, as Chrome and Android record it, goes up', async () => {
      const res = await upload(client, webm, 'video/webm', 64 * 1024);
      assertEquals(res.status, 200, await res.text());
    });

    await t.step("a video can't go into the voice-notes bucket", async () => {
      const res = await upload(client, mp4, 'video/mp4', 1024, 'voice-notes');
      await res.body?.cancel();
      assert(res.status >= 400 && res.status < 500, `status ${res.status}`);
    });

    await t.step('audio is refused under a video note', async () => {
      const res = await upload(client, mp4, 'audio/mp4', 1024);
      await res.body?.cancel();
      assert(res.status >= 400 && res.status < 500, `status ${res.status}`);
    });

    await t.step('an MP4 video, as Safari records it, of exactly 3 MiB goes up', async () => {
      const res = await upload(client, mp4, 'video/mp4', 3 * MIB);
      assertEquals(res.status, 200, await res.text());
    });

    await t.step('one byte more is refused', async () => {
      const res = await upload(client, big, 'video/mp4', 3 * MIB + 1);
      await res.body?.cancel();
      assert(res.status >= 400 && res.status < 500, `status ${res.status}`);
    });

    await t.step('a fourth video today is refused', async () => {
      const r = await rest(client, 'POST', 'voice_notes', {
        client_id: CLIENT,
        storage_path: `${CLIENT}/${crypto.randomUUID()}.mp4`,
        duration_sec: 5,
        mime_type: 'video/mp4',
        client_generated_id: crypto.randomUUID(),
      });
      assertEquals(r.status, 400, JSON.stringify(r.json));
      assertEquals([r.json?.code, r.json?.message], ['23514', "that's enough videos for now"]);
    });

    await t.step("a signed upsert URL can't write a video's file a second time", async () => {
      // `big` has no file yet (one byte too many was refused), so Storage checks only the insert
      // policy when the URL is made, then uploads through it as its own superuser.
      const signed = await fetch(`${API}/storage/v1/object/upload/sign/video-notes/${big}`, {
        method: 'POST',
        headers: headers(client, { 'x-upsert': 'true' }),
      });
      const { token } = (await signed.json()) as { token?: string };
      assert(token, `status ${signed.status}`);
      const put = (fill: number) =>
        fetch(`${API}/storage/v1/object/upload/sign/video-notes/${big}?token=${token}`, {
          method: 'PUT',
          headers: { 'content-type': 'video/mp4', 'x-upsert': 'true' },
          body: new Uint8Array(1000).fill(fill),
        });
      const first = await put(1);
      assertEquals(first.status, 200, await first.text());
      const again = await put(2);
      const said = await again.text();
      assert(again.status >= 400, `rewritten: ${again.status} ${said}`);
    });

    await t.step("the coach can't download one straight from Storage (voice-note-url signs it)", async () => {
      const res = await fetch(`${API}/storage/v1/object/authenticated/video-notes/${mp4}`, {
        headers: headers(coach),
      });
      await res.body?.cancel();
      assert(res.status >= 400, `status ${res.status}`);
    });
  } finally {
    for (const path of paths) {
      const res = await fetch(`${API}/storage/v1/object/video-notes/${path}`, {
        method: 'DELETE',
        headers: headers(client),
      });
      await res.body?.cancel();
      await rest(client, 'DELETE', `voice_notes?storage_path=eq.${encodeURIComponent(path)}`);
    }
    await consent(client, false);
  }
});
