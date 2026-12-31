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

async function downloads(): Promise<{ downloads_month: number; files_month: number }> {
  const res = await fetch(`${API}/rest/v1/rpc/download_summary`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${await jwt(COACH, 'aal2')}`,
      'content-type': 'application/json',
      accept: 'application/vnd.pgrst.object+json',
    },
    body: '{}',
  });
  assertEquals(res.status, 200);
  return await res.json();
}

Deno.test('a recording signed for a client is counted in the download estimate, by its size', async () => {
  const coach = await jwt(COACH, 'aal2');
  const client = await jwt(CLIENT, 'aal1');
  const rest = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${API}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: ANON_KEY,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        prefer: 'return=representation',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  // A practice in Ana's programme, as she reads it, given a recording of 3 MiB.
  const mine = await rest(client, 'GET', 'practices?select=id,audio_path&type=neq.supplement&limit=1');
  assertEquals(mine.status, 200, JSON.stringify(mine.json));
  const practice = mine.json[0].id as string;
  const before = mine.json[0].audio_path as string | null;
  const path = `${COACH}/${crypto.randomUUID()}.m4a`;
  const object = `${API}/storage/v1/object/practice-audio/${path}`;
  const up = await fetch(object, {
    method: 'POST',
    headers: { apikey: ANON_KEY, authorization: `Bearer ${coach}`, 'content-type': 'audio/mp4' },
    body: new Uint8Array(3 * 1048576).fill(7),
  });
  assertEquals(up.status, 200, await up.text());
  try {
    const r = await rest(coach, 'PATCH', `practices?id=eq.${practice}`, { audio_path: path });
    assertEquals(r.status, 200, JSON.stringify(r.json));
    const start = await downloads();
    const res = await fetch(`${API}/functions/v1/practice-audio-url`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, authorization: `Bearer ${client}`, 'content-type': 'application/json' },
      body: JSON.stringify({ practice_id: practice }),
    });
    assertEquals(res.status, 200, await res.text());
    // Counted after the answer (EdgeRuntime.waitUntil), so it may land a moment later.
    let now = await downloads();
    for (let i = 0; i < 30 && now.files_month < start.files_month + 1; i++) {
      await new Promise((r) => setTimeout(r, 100));
      now = await downloads();
    }
    assertEquals(now.files_month, start.files_month + 1);
    assert(
      now.downloads_month >= start.downloads_month + 3 * 1048576,
      `${start.downloads_month} → ${now.downloads_month}`,
    );
    assertEquals(now.downloads_month % 1048576, 0, 'in whole MiB');
    // A refusal counts nothing.
    const stranger = await jwt('11111111-1111-4111-8111-000000000199', 'aal1');
    const refused = await fetch(`${API}/functions/v1/practice-audio-url`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, authorization: `Bearer ${stranger}`, 'content-type': 'application/json' },
      body: JSON.stringify({ practice_id: practice }),
    });
    await refused.body?.cancel();
    assert(refused.status === 401 || refused.status === 403, `status ${refused.status}`);
    await new Promise((r) => setTimeout(r, 500));
    assertEquals((await downloads()).files_month, now.files_month);
  } finally {
    await rest(coach, 'PATCH', `practices?id=eq.${practice}`, { audio_path: before });
    await fetch(object, {
      method: 'DELETE',
      headers: { apikey: ANON_KEY, authorization: `Bearer ${coach}` },
    });
  }
});

Deno.test(
  'the download estimate is refused to a client and to the coach without AAL2; nobody counts through the API',
  async () => {
    for (const [sub, aal] of [
      [CLIENT, 'aal2'],
      [COACH, 'aal1'],
    ] as const) {
      const res = await fetch(`${API}/rest/v1/rpc/download_summary`, {
        method: 'POST',
        headers: {
          apikey: ANON_KEY,
          authorization: `Bearer ${await jwt(sub, aal)}`,
          'content-type': 'application/json',
        },
        body: '{}',
      });
      assertEquals((await res.json()).code, '42501', `${sub} at ${aal}`);
    }
    const res = await fetch(`${API}/rest/v1/rpc/note_download`, {
      method: 'POST',
      headers: {
        apikey: ANON_KEY,
        authorization: `Bearer ${await jwt(COACH, 'aal2')}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ bucket: 'practice-audio', path: 'x' }),
    });
    const body = await res.json();
    assert(body.code === '42501' || body.code === 'PGRST202', `code ${body.code}`);
  },
);
