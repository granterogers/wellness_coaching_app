// Integration: the functions count their calls into the coach's usage panel (note_usage with the
// runtime's service key), and the coach reads the figures through usage_summary. Needs the local
// stack (seeded) and `supabase functions serve`, as the other tests here.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const COACH = '11111111-1111-4111-8111-000000000001';
const CLIENT = '11111111-1111-4111-8111-000000000101';

async function summary(sub: string, aal: 'aal1' | 'aal2'): Promise<Response> {
  return await fetch(`${API}/rest/v1/rpc/usage_summary`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${await jwt(sub, aal)}`,
      'content-type': 'application/json',
      accept: 'application/vnd.pgrst.object+json',
    },
    body: '{}',
  });
}

async function callsToday(): Promise<number> {
  const res = await summary(COACH, 'aal2');
  assertEquals(res.status, 200);
  const body = await res.json();
  return body.calls_today as number;
}

Deno.test('a function call is counted, and the coach sees it in the figures', async () => {
  const before = await callsToday();
  // A request it turns away still counts: the plan counts every call. (Preflights are answered by
  // the local gateway, before any function.)
  const res = await fetch(`${API}/functions/v1/voice-note-url`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${await jwt(COACH, 'aal2')}`,
      'content-type': 'application/json',
    },
    body: '{}',
  });
  await res.body?.cancel();
  // The count runs after the answer (EdgeRuntime.waitUntil), so it may land a moment later.
  let after = await callsToday();
  for (let i = 0; i < 30 && after < before + 1; i++) {
    await new Promise((r) => setTimeout(r, 100));
    after = await callsToday();
  }
  assert(after >= before + 1, `calls today went from ${before} to ${after}`);
});

Deno.test('the figures are refused to a client and to the coach without AAL2', async () => {
  for (const [sub, aal] of [
    [CLIENT, 'aal2'],
    [COACH, 'aal1'],
  ] as const) {
    const res = await summary(sub, aal);
    const body = await res.json();
    assertEquals(body.code, '42501', `${sub} at ${aal}`);
  }
});

Deno.test('nobody counts through the API but the service role', async () => {
  const res = await fetch(`${API}/rest/v1/rpc/note_usage`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${await jwt(COACH, 'aal2')}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ kind: 'function', name: 'invite-client' }),
  });
  const body = await res.json();
  assert(res.status === 401 || res.status === 403 || res.status === 404, `status ${res.status}`);
  assert(body.code === '42501' || body.code === 'PGRST202', `code ${body.code}`);
});
