// Integration: retention in Supabase Edge Runtime against the local stack (seeded, plus
// tests/retention_fixture.sql), with a mock Resend on the host (test.env points RESEND_API_URL at
// host.docker.internal:54399). Who is due, and when, is Postgres's (pgTAP 051, which ages its
// people); the run's steps are the shared module's (unit tests). Here, end to end: the function
// answers only to the shared secret, with no user token; one run emails R2 the export reminder (in
// Spanish, confirmed, so the next run doesn't send it again) and removes R1's voice-note file and
// then R1's account; seeded accounts stay. Needs `supabase db reset`, the fixture applied with psql,
// and `supabase functions serve --env-file supabase/functions/test.env`. Deletes R1.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const FUNCTION = `${API}/functions/v1/retention`;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
// The fixed local test value from test.env (not a real secret).
const CRON_SECRET = 'local-test-cron-secret-0123456789abcdef';
const MOCK_PORT = 54399;
const COACH = '11111111-1111-4111-8111-000000000001';
const R1 = '00000000-0000-4000-8000-0000000099a1';
const R2 = '00000000-0000-4000-8000-0000000099a2';

interface Sent {
  idem: string | null;
  body: { to: string[]; subject: string; text: string };
}

const call = (headers: Record<string, string>, method = 'POST') =>
  fetch(FUNCTION, { method, headers: { 'content-type': 'application/json', ...headers } });

const service = (extra: Record<string, string> = {}) => ({
  apikey: SERVICE_KEY,
  authorization: `Bearer ${SERVICE_KEY}`,
  ...extra,
});

async function rosterSize(): Promise<number> {
  const res = await fetch(`${API}/rest/v1/coach_client_summary?select=client_id`, {
    headers: { apikey: ANON_KEY, authorization: `Bearer ${await jwt(COACH, 'aal2')}` },
  });
  const body = await res.json();
  assert(res.ok && Array.isArray(body), `roster ${res.status}`);
  return body.length;
}

async function accountExists(id: string): Promise<boolean> {
  const res = await fetch(`${API}/auth/v1/admin/users/${id}`, { headers: service() });
  await res.body?.cancel();
  assert(res.status === 200 || res.status === 404, `admin user ${res.status}`);
  return res.status === 200;
}

async function files(id: string): Promise<number> {
  const res = await fetch(`${API}/storage/v1/object/list/voice-notes`, {
    method: 'POST',
    headers: service({ 'content-type': 'application/json' }),
    body: JSON.stringify({ prefix: `${id}/`, limit: 100, offset: 0 }),
  });
  const body = await res.json();
  assert(res.ok && Array.isArray(body), `list ${res.status}`);
  return body.length;
}

Deno.test('retention answers only to the shared secret', async () => {
  const tries: Record<string, string>[] = [{}, { 'x-cron-secret': 'wrong-secret-wrong-secret-wrong-secret' }];
  for (const headers of tries) {
    const res = await call(headers);
    assertEquals(res.status, 401);
    await res.body?.cancel();
  }
  // A signed-in person's token is no way in either.
  const res = await call({ authorization: `Bearer ${await jwt(COACH, 'aal2')}`, apikey: ANON_KEY });
  assertEquals(res.status, 401);
  await res.body?.cancel();
  const get = await call({ 'x-cron-secret': CRON_SECRET }, 'GET');
  assertEquals(get.status, 405);
  await get.body?.cancel();
});

Deno.test('one run reminds R2 and deletes R1 with their files; seeded accounts stay', async (t) => {
  assert(
    ANON_KEY && SERVICE_KEY && Deno.env.get('SUPABASE_JWT_SECRET'),
    'set SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_JWT_SECRET',
  );
  assert(await accountExists(R1), 'apply tests/retention_fixture.sql after db reset');
  const sent: Sent[] = [];
  const mock = Deno.serve({ hostname: '0.0.0.0', port: MOCK_PORT, onListen: () => {} }, async (req) => {
    sent.push({ idem: req.headers.get('idempotency-key'), body: await req.json() });
    return Response.json({ id: crypto.randomUUID() });
  });
  try {
    const up = await fetch(`${API}/storage/v1/object/voice-notes/${R1}/${crypto.randomUUID()}.m4a`, {
      method: 'POST',
      headers: service({ 'content-type': 'audio/mp4' }),
      body: new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
    });
    await up.body?.cancel();
    assert(up.ok, `upload ${up.status}`);
    assertEquals(await files(R1), 1);
    const before = await rosterSize();

    await t.step('the run', async () => {
      const res = await call({ 'x-cron-secret': CRON_SECRET });
      const body = await res.json();
      assertEquals(res.status, 200, JSON.stringify(body));
      assertEquals(body, { reminded: 1, unconfirmed: 0, remindFailed: 0, deleted: 1, kept: 0, failed: 0 });
    });

    await t.step('R2 got one reminder, in Spanish, naming a day and linking to Me', () => {
      assertEquals(sent.length, 1);
      const email = sent[0]!;
      assertEquals(email.body.to, ['retention-r2@example.test']);
      assertEquals(email.body.subject, 'Tus datos de Grant Rogers Wellness');
      assertStringIncludes(email.body.text, 'Hola, Ramón:');
      assertStringIncludes(email.body.text, 'borraremos tu cuenta');
      assertStringIncludes(email.body.text, '/me');
      assert(email.idem?.startsWith(`retention/${R2}/`), email.idem ?? 'no key');
      assertStringIncludes(email.body.text, 'Descargar mis datos');
    });

    await t.step("R1's file and account are gone; R2 and the seed stay", async () => {
      assertEquals(await files(R1), 0);
      assertEquals(await accountExists(R1), false);
      assertEquals(await accountExists(R2), true);
      assertEquals(await rosterSize(), before);
    });

    await t.step('a second run sends nothing again (the reminder was confirmed)', async () => {
      const res = await call({ 'x-cron-secret': CRON_SECRET });
      const body = await res.json();
      assertEquals(res.status, 200, JSON.stringify(body));
      assertEquals(body, { reminded: 0, unconfirmed: 0, remindFailed: 0, deleted: 0, kept: 0, failed: 0 });
      assertEquals(sent.length, 1);
    });
  } finally {
    await mock.shutdown();
  }
});
