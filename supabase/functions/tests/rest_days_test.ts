// Integration: the weekly rest allowance under concurrency, through PostgREST. Needs
// `supabase start` and `supabase db reset` (seed). Two devices taking the last rest day of a week at
// the same moment: exactly one gets it.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const COACH = '11111111-1111-4111-8111-000000000001';
// Seeded, active, with health-data consent.
const CLIENT = '11111111-1111-4111-8111-000000000104';

async function rest(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}/rest/v1/${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      apikey: ANON_KEY,
      prefer: 'return=representation',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

// Two days of one ISO week (UTC), neither in the future and both within the past week.
function sameWeek(): [string, string] {
  const now = new Date();
  const back = now.getUTCDay() === 1 ? 7 : 1; // Monday: use last Monday and Tuesday
  const first = new Date(now.getTime() - back * 86_400_000);
  const second = new Date(first.getTime() + 86_400_000);
  return [first.toISOString().slice(0, 10), second.toISOString().slice(0, 10)];
}

Deno.test('rest allowance under concurrency', async () => {
  assert(ANON_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET');
  const coach = await jwt(COACH, 'aal2');
  const client = await jwt(CLIENT, 'aal1');
  const allowance = (days: number) => rest(coach, 'POST', 'rpc/set_rest_allowance', { client: CLIENT, days });

  const days = sameWeek();
  const clear = async () => {
    for (const day of days) await rest(client, 'DELETE', `rest_days?local_date=eq.${day}`);
  };
  assertEquals((await allowance(1)).status, 204);
  try {
    await clear();
    const replies = await Promise.all(
      days.map((day) => rest(client, 'POST', 'rest_days', { client_id: CLIENT, local_date: day })),
    );
    assertEquals(replies.map((r) => r.status).sort(), [201, 400], JSON.stringify(replies));
    const taken = await rest(client, 'GET', `rest_days?local_date=in.(${days.join(',')})&select=local_date`);
    assertEquals(taken.json.length, 1);
    // The queue replaying the day it got: a duplicate (409), not a used allowance (400).
    const replay = await rest(client, 'POST', 'rest_days', {
      client_id: CLIENT,
      local_date: taken.json[0].local_date,
    });
    assertEquals(replay.status, 409, JSON.stringify(replay.json));
  } finally {
    await clear();
    await allowance(2);
  }
});
