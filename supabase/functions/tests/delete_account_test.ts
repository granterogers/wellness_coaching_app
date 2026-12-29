// Integration (brief §19: export ⇒ delete ⇒ files gone and the client can't sign in): delete-account
// in Supabase Edge Runtime against the local stack (seeded). Needs `supabase start`,
// `supabase db reset` and `supabase functions serve --env-file supabase/functions/test.env`.
// A fresh client is made for the test (the seed's own clients are left alone), invited by the
// seeded coach, with a voice note and its file.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const FUNCTION = `${API}/functions/v1/delete-account`;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const COACH = '11111111-1111-4111-8111-000000000001';
const CONFIRM = { confirm: 'delete my account' };

const headers = (token: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${token}`,
  apikey: ANON_KEY,
  ...extra,
});
const service = (extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${SERVICE_KEY}`,
  apikey: SERVICE_KEY,
  ...extra,
});

async function call(url: string, init: RequestInit) {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

const rpc = (token: string, name: string, body: unknown = {}) =>
  call(`${API}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify(body),
  });
const insert = (token: string, table: string, row: unknown) =>
  call(`${API}/rest/v1/${table}`, {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json', prefer: 'return=minimal' }),
    body: JSON.stringify(row),
  });
const asService = (path: string) => call(`${API}/${path}`, { headers: service() });
const remove = (token: string, body: unknown = CONFIRM) =>
  call(FUNCTION, {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify(body),
  });

/** A new client of the seeded coach, signed in once, with consent to voice notes and one note. */
async function makeClient() {
  const email = `delete-${crypto.randomUUID()}@account.example.test`;
  const created = await call(`${API}/auth/v1/admin/users`, {
    method: 'POST',
    headers: service({ 'content-type': 'application/json' }),
    body: JSON.stringify({ email, email_confirm: true }),
  });
  assertEquals(created.status, 200, JSON.stringify(created.body));
  const id = (created.body as { id: string }).id;
  const coach = await jwt(COACH, 'aal2');
  const invited = await rpc(coach, 'invite_client', {
    client_email: email,
    client_name: 'Dee Lete',
    client_locale: 'en',
    client_timezone: 'Europe/London',
  });
  assertEquals((invited.body as { result: string }).result, 'invited', JSON.stringify(invited.body));
  const token = await jwt(id, 'aal1');
  assertEquals((await rpc(token, 'activate_my_membership')).status, 204);
  for (const kind of ['health_data', 'voice_notes']) {
    const c = await insert(token, 'consents', {
      user_id: id,
      client_generated_id: crypto.randomUUID(),
      kind,
      granted: true,
      policy_version: '2026-12',
    });
    assertEquals(c.status, 201, JSON.stringify(c.body));
  }
  // A started programme the client has ticked: rows whose guards refuse deletes from the API.
  const today = new Date().toISOString().slice(0, 10);
  const made = async (table: string, row: Record<string, unknown>) => {
    const res = await call(`${API}/rest/v1/${table}?select=id`, {
      method: 'POST',
      headers: headers(coach, {
        'content-type': 'application/json',
        prefer: 'return=representation',
        accept: 'application/vnd.pgrst.object+json',
      }),
      body: JSON.stringify(row),
    });
    assertEquals(res.status, 201, `${table}: ${JSON.stringify(res.body)}`);
    return (res.body as { id: string }).id;
  };
  const practice = await made('practices', {
    coach_id: COACH,
    type: 'breathwork',
    title_en: 'Box',
    title_es: 'Caja',
    duration_min: 5,
  });
  const programme = await made('programmes', {
    coach_id: COACH,
    client_id: id,
    title: 'Calm',
    starts_on: today,
    ends_on: today,
    status: 'active',
  });
  const item = await made('programme_items', {
    programme_id: programme,
    practice_id: practice,
    cadence: 'daily',
    valid_from: today,
  });
  const tick = await insert(token, 'completions', {
    client_id: id,
    programme_item_id: item,
    scheduled_for: today,
    tz: 'UTC',
    status: 'done',
    completed_at: new Date().toISOString(),
    client_generated_id: crypto.randomUUID(),
  });
  assertEquals(tick.status, 201, JSON.stringify(tick.body));
  const path = `${id}/${crypto.randomUUID()}.m4a`;
  const row = await insert(token, 'voice_notes', {
    client_id: id,
    storage_path: path,
    duration_sec: 3,
    mime_type: 'audio/mp4',
    client_generated_id: crypto.randomUUID(),
  });
  assertEquals(row.status, 201, JSON.stringify(row.body));
  const upload = await call(`${API}/storage/v1/object/voice-notes/${path}`, {
    method: 'POST',
    headers: headers(token, { 'content-type': 'audio/mp4' }),
    body: new Uint8Array(1024).fill(3),
  });
  assertEquals(upload.status, 200, JSON.stringify(upload.body));
  return { id, email, token, path };
}

Deno.test('delete-account: export, then delete, then nothing is left', async (t) => {
  assert(ANON_KEY && SERVICE_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set the local stack keys');
  const { id, email, token, path } = await makeClient();
  const other = await makeClient();

  await t.step('the export holds the voice note, and its file downloads', async () => {
    const exported = await rpc(token, 'export_my_data');
    assertEquals(exported.status, 200);
    const notes = (exported.body as { voice_notes: { storage_path: string }[] }).voice_notes;
    assertEquals(
      notes.map((n) => n.storage_path),
      [path],
    );
    const file = await fetch(`${API}/storage/v1/object/voice-notes/${path}`, { headers: headers(token) });
    assertEquals(file.status, 200);
    assertEquals((await file.arrayBuffer()).byteLength, 1024);
  });

  await t.step('a video note too (its own consent, its file in video-notes)', async () => {
    const c = await insert(token, 'consents', {
      user_id: id,
      client_generated_id: crypto.randomUUID(),
      kind: 'video_notes',
      granted: true,
      policy_version: '2026-12',
    });
    assertEquals(c.status, 201, JSON.stringify(c.body));
    const video = `${id}/${crypto.randomUUID()}.mp4`;
    const row = await insert(token, 'voice_notes', {
      client_id: id,
      storage_path: video,
      duration_sec: 9,
      mime_type: 'video/mp4',
      client_generated_id: crypto.randomUUID(),
    });
    assertEquals(row.status, 201, JSON.stringify(row.body));
    const upload = await call(`${API}/storage/v1/object/video-notes/${video}`, {
      method: 'POST',
      headers: headers(token, { 'content-type': 'video/mp4' }),
      body: new Uint8Array(2048).fill(4),
    });
    assertEquals(upload.status, 200, JSON.stringify(upload.body));
  });

  await t.step('a profile photo, made their current photo (DECISIONS 2026-12-29)', async () => {
    const photo = `${id}/${crypto.randomUUID()}.jpg`;
    const upload = await call(`${API}/storage/v1/object/profile-photos/${photo}`, {
      method: 'POST',
      headers: headers(token, { 'content-type': 'image/jpeg' }),
      body: new Uint8Array([0xff, 0xd8, ...new Uint8Array(1022).fill(5)]),
    });
    assertEquals(upload.status, 200, JSON.stringify(upload.body));
    const set = await rpc(token, 'set_my_photo', { path: photo });
    assertEquals([set.status, set.body], [200, null], JSON.stringify(set.body));
    const profile = await asService(`rest/v1/profiles?id=eq.${id}&select=avatar_path`);
    assertEquals(profile.body, [{ avatar_path: photo }]);
  });

  await t.step('the coach cannot delete their own account here', async () => {
    const res = await remove(await jwt(COACH, 'aal2'));
    assertEquals(res.status, 403);
    assertEquals((await asService(`auth/v1/admin/users/${COACH}`)).status, 200);
  });

  await t.step('without a signed-in client, or by GET, nothing happens', async () => {
    const none = await call(FUNCTION, {
      method: 'POST',
      headers: { apikey: ANON_KEY, 'content-type': 'application/json' },
      body: JSON.stringify(CONFIRM),
    });
    assertEquals(none.status, 401);
    assertEquals((await remove(ANON_KEY)).status, 401);
    assertEquals((await call(FUNCTION, { headers: headers(token) })).status, 405);
    assertEquals((await asService(`auth/v1/admin/users/${id}`)).status, 200);
  });

  await t.step('without the confirmation nothing happens', async () => {
    assertEquals((await remove(token, { confirm: 'yes' })).status, 400);
    assertEquals((await asService(`auth/v1/admin/users/${id}`)).status, 200);
  });

  await t.step('the client deletes their account', async () => {
    const res = await remove(token);
    assertEquals(res.status, 200, JSON.stringify(res.body));
    assertEquals(res.body, { deleted: true });
  });

  await t.step('their files are gone', async () => {
    const listed = await call(`${API}/storage/v1/object/list/voice-notes`, {
      method: 'POST',
      headers: service({ 'content-type': 'application/json' }),
      body: JSON.stringify({ prefix: `${id}/`, limit: 100 }),
    });
    assertEquals(listed.body, []);
  });

  await t.step('their video files are gone too', async () => {
    const listed = await call(`${API}/storage/v1/object/list/video-notes`, {
      method: 'POST',
      headers: service({ 'content-type': 'application/json' }),
      body: JSON.stringify({ prefix: `${id}/`, limit: 100 }),
    });
    assertEquals(listed.body, []);
  });

  await t.step('their profile photo is gone too, the current one included', async () => {
    const listed = await call(`${API}/storage/v1/object/list/profile-photos`, {
      method: 'POST',
      headers: service({ 'content-type': 'application/json' }),
      body: JSON.stringify({ prefix: `${id}/`, limit: 100 }),
    });
    assertEquals(listed.body, []);
  });

  await t.step('their account and every row are gone', async () => {
    assertEquals((await asService(`auth/v1/admin/users/${id}`)).status, 404);
    for (const [table, column] of [
      ['profiles', 'id'],
      ['coach_clients', 'client_id'],
      ['client_settings', 'client_id'],
      ['consents', 'user_id'],
      ['voice_notes', 'client_id'],
      ['programmes', 'client_id'],
      ['completions', 'client_id'],
    ]) {
      const rows = await asService(`rest/v1/${table}?${column}=eq.${id}&select=${column}`);
      assertEquals(rows.body, [], table);
    }
  });

  await t.step('another client keeps their account, rows and files', async () => {
    assertEquals((await asService(`auth/v1/admin/users/${other.id}`)).status, 200);
    const rows = await asService(`rest/v1/voice_notes?client_id=eq.${other.id}&select=storage_path`);
    assertEquals(rows.body, [{ storage_path: other.path }]);
    const ticks = await asService(`rest/v1/completions?client_id=eq.${other.id}&select=status`);
    assertEquals(ticks.body, [{ status: 'done' }]);
    const file = await fetch(`${API}/storage/v1/object/voice-notes/${other.path}`, {
      headers: headers(other.token),
    });
    assertEquals([file.status, (await file.arrayBuffer()).byteLength], [200, 1024]);
  });

  await t.step('they cannot sign in again', async () => {
    const otp = await call(`${API}/auth/v1/otp`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ email, create_user: false }),
    });
    assert(otp.status >= 400, `a code was offered (status ${otp.status})`);
  });

  await t.step('a token from before finds no account to delete', async () => {
    assertEquals((await remove(token)).status, 404);
  });
});

Deno.test(
  'delete-account: a sign-in account with no profile (its invite never landed) is deleted',
  async () => {
    const created = await call(`${API}/auth/v1/admin/users`, {
      method: 'POST',
      headers: service({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        email: `orphan-${crypto.randomUUID()}@account.example.test`,
        email_confirm: true,
      }),
    });
    assertEquals(created.status, 200, JSON.stringify(created.body));
    const { id, email } = created.body as { id: string; email: string };
    // A real session (Auth checks it, unlike a minted token): a magic link, verified.
    const link = await call(`${API}/auth/v1/admin/generate_link`, {
      method: 'POST',
      headers: service({ 'content-type': 'application/json' }),
      body: JSON.stringify({ type: 'magiclink', email }),
    });
    assertEquals(link.status, 200, JSON.stringify(link.body));
    const verified = await call(`${API}/auth/v1/verify`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'magiclink',
        token_hash: (link.body as { hashed_token: string }).hashed_token,
      }),
    });
    assertEquals(verified.status, 200, JSON.stringify(verified.body));
    const res = await remove((verified.body as { access_token: string }).access_token);
    assertEquals([res.status, res.body], [200, { deleted: true }]);
    assertEquals((await asService(`auth/v1/admin/users/${id}`)).status, 404);
  },
);
