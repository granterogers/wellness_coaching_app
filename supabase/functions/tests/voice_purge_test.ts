// Integration: purge-voice-notes (brief §15) against the local stack (seeded), served with
// `supabase functions serve --env-file supabase/functions/test.env`. A client who withdraws
// voice-note consent loses the notes recorded before it, files and rows; another client's notes
// stay; the function answers only to the shared secret, with no user token at all.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const FUNCTION = `${API}/functions/v1/purge-voice-notes`;
// The fixed local test value from test.env (not a real secret).
const CRON_SECRET = 'local-test-cron-secret-0123456789abcdef';

// Seeded, active, with health-data consent: the one who withdraws.
const LEAVING = '11111111-1111-4111-8111-000000000102';
// Seeded, active, with health-data and voice-note consent: a bystander.
const STAYING = '11111111-1111-4111-8111-000000000101';

const headers = (token: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${token}`,
  apikey: ANON_KEY,
  ...extra,
});

async function rest(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}/rest/v1/${path}`, {
    method,
    headers: headers(token, { 'content-type': 'application/json', prefer: 'return=representation' }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function consent(user: string, granted: boolean) {
  const r = await rest(await jwt(user, 'aal1'), 'POST', 'consents', {
    user_id: user,
    client_generated_id: crypto.randomUUID(),
    kind: 'voice_notes',
    granted,
    policy_version: '2026-12',
  });
  assertEquals(r.status, 201, JSON.stringify(r.json));
}

/** A note as the app sends it: the row, then its file. Returns its path. */
async function note(user: string): Promise<string> {
  const token = await jwt(user, 'aal1');
  const path = `${user}/${crypto.randomUUID()}.m4a`;
  const row = await rest(token, 'POST', 'voice_notes', {
    client_id: user,
    storage_path: path,
    duration_sec: 3,
    mime_type: 'audio/mp4',
    client_generated_id: crypto.randomUUID(),
  });
  assertEquals(row.status, 201, JSON.stringify(row.json));
  const up = await fetch(`${API}/storage/v1/object/voice-notes/${path}`, {
    method: 'POST',
    headers: headers(token, { 'content-type': 'audio/mp4' }),
    body: new Uint8Array(1024).fill(5),
  });
  assertEquals(up.status, 200, await up.text());
  return path;
}

/** Whether the row and the file are still there (looked up with the service key). */
async function present(path: string): Promise<{ row: boolean; file: boolean }> {
  const service = { authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY };
  const rows = await fetch(
    `${API}/rest/v1/voice_notes?select=id&storage_path=eq.${encodeURIComponent(path)}`,
    { headers: service },
  );
  const file = await fetch(`${API}/storage/v1/object/authenticated/voice-notes/${path}`, {
    headers: service,
  });
  await file.body?.cancel();
  return { row: ((await rows.json()) as unknown[]).length === 1, file: file.status === 200 };
}

const call = (extra: Record<string, string> = {}, method = 'POST') =>
  fetch(FUNCTION, { method, headers: { 'content-type': 'application/json', ...extra } });

Deno.test('purge-voice-notes removes what was recorded before a withdrawal', async (t) => {
  assert(
    ANON_KEY && SERVICE_KEY && Deno.env.get('SUPABASE_JWT_SECRET'),
    'set SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_JWT_SECRET',
  );
  await consent(LEAVING, true);
  const gone = await note(LEAVING);
  const kept = await note(STAYING);
  await consent(LEAVING, false);

  try {
    await t.step('no secret, a wrong one, or a user token: refused, nothing removed', async () => {
      const tries: Record<string, string>[] = [
        {},
        { 'x-cron-secret': 'wrong-secret-wrong-secret-wrong-secret' },
        { authorization: `Bearer ${await jwt(LEAVING, 'aal1')}` },
      ];
      for (const extra of tries) {
        const res = await call(extra);
        assertEquals(res.status, 401, await res.text());
      }
      const wrongMethod = await call({ 'x-cron-secret': CRON_SECRET }, 'GET');
      await wrongMethod.body?.cancel();
      assertEquals(wrongMethod.status, 405);
      assertEquals(await present(gone), { row: true, file: true });
    });

    await t.step('with the secret: the withdrawn notes go, files and rows; others stay', async () => {
      const res = await call({ 'x-cron-secret': CRON_SECRET });
      const body = await res.json();
      assertEquals(res.status, 200, JSON.stringify(body));
      assert(body.removed >= 1, JSON.stringify(body));
      assertEquals(body.more, false);
      assertEquals(await present(gone), { row: false, file: false });
      assertEquals(await present(kept), { row: true, file: true });
    });

    await t.step('a second run has nothing left to do', async () => {
      const res = await call({ 'x-cron-secret': CRON_SECRET });
      assertEquals(await res.json(), { removed: 0, orphans: 0, more: false });
    });

    await t.step('a note recorded after consent is given again stays', async () => {
      await consent(LEAVING, true);
      const later = await note(LEAVING);
      const res = await call({ 'x-cron-secret': CRON_SECRET });
      assertEquals(await res.json(), { removed: 0, orphans: 0, more: false });
      assertEquals(await present(later), { row: true, file: true });
      // Tidy up as the client would: the file, then its row.
      const token = await jwt(LEAVING, 'aal1');
      const del = await fetch(`${API}/storage/v1/object/voice-notes/${later}`, {
        method: 'DELETE',
        headers: headers(token),
      });
      await del.body?.cancel();
      await rest(token, 'DELETE', `voice_notes?storage_path=eq.${encodeURIComponent(later)}`);
    });
  } finally {
    // Leave the seed as it was: the bystander's note gone, the leaving client without consent.
    const token = await jwt(STAYING, 'aal1');
    const del = await fetch(`${API}/storage/v1/object/voice-notes/${kept}`, {
      method: 'DELETE',
      headers: headers(token),
    });
    await del.body?.cancel();
    await rest(token, 'DELETE', `voice_notes?storage_path=eq.${encodeURIComponent(kept)}`);
    await consent(LEAVING, false);
  }
});

Deno.test(
  'purge-voice-notes removes a video note, from video-notes, once video consent is withdrawn',
  async () => {
    assert(ANON_KEY && SERVICE_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set the local stack keys');
    const token = await jwt(LEAVING, 'aal1');
    const videoConsent = async (granted: boolean) => {
      const r = await rest(token, 'POST', 'consents', {
        user_id: LEAVING,
        client_generated_id: crypto.randomUUID(),
        kind: 'video_notes',
        granted,
        policy_version: '2026-12',
      });
      assertEquals(r.status, 201, JSON.stringify(r.json));
    };
    const service = { authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY };
    const path = `${LEAVING}/${crypto.randomUUID()}.mp4`;
    await videoConsent(true);
    const row = await rest(token, 'POST', 'voice_notes', {
      client_id: LEAVING,
      storage_path: path,
      duration_sec: 9,
      mime_type: 'video/mp4',
      client_generated_id: crypto.randomUUID(),
    });
    assertEquals(row.status, 201, JSON.stringify(row.json));
    const up = await fetch(`${API}/storage/v1/object/video-notes/${path}`, {
      method: 'POST',
      headers: headers(token, { 'content-type': 'video/mp4' }),
      body: new Uint8Array(2048).fill(6),
    });
    assertEquals(up.status, 200, await up.text());
    await videoConsent(false);

    const res = await call({ 'x-cron-secret': CRON_SECRET });
    const body = await res.json();
    assertEquals(res.status, 200, JSON.stringify(body));
    assert(body.removed >= 1 && typeof body.orphans === 'number', JSON.stringify(body));
    const rows = await fetch(
      `${API}/rest/v1/voice_notes?select=id&storage_path=eq.${encodeURIComponent(path)}`,
      {
        headers: service,
      },
    );
    assertEquals(await rows.json(), []);
    const file = await fetch(`${API}/storage/v1/object/authenticated/video-notes/${path}`, {
      headers: service,
    });
    await file.body?.cancel();
    assert(file.status >= 400, `the video file is still there (${file.status})`);
  },
);
