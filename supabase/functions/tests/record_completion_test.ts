// Integration: record_completion under concurrency against the local stack (seeded), through
// PostgREST like the app's offline queue. Needs `supabase start` and `supabase db reset` (seed).
// Offline replays can fire the same tick many times at once, and two devices can tick the same
// practice for the same day: either way there is one row, and done never goes back to partial.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
// The local stack's service key: the coach can't start a programme before the client's today, so
// the one that started five days ago (for ticks on past days) is made directly.
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const COACH = '11111111-1111-4111-8111-000000000001';
// Seeded, active, with health-data consent.
const CLIENT = '11111111-1111-4111-8111-000000000105';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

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
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

Deno.test('record_completion under concurrency', async (t) => {
  assert(
    ANON_KEY && SERVICE_KEY && Deno.env.get('SUPABASE_JWT_SECRET'),
    'set SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_JWT_SECRET',
  );
  const coach = await jwt(COACH, 'aal2');
  const client = await jwt(CLIENT, 'aal1');

  // A practice and a fresh active programme for the client (any earlier one is ended first).
  const practice = await rest(coach, 'POST', 'practices', {
    coach_id: COACH,
    type: 'breathwork',
    title_en: 'Concurrency breath',
    title_es: 'Respiración concurrente',
    duration_min: 5,
  });
  assertEquals(practice.status, 201, JSON.stringify(practice.json));
  const ended = await rest(coach, 'PATCH', `programmes?client_id=eq.${CLIENT}&status=eq.active`, {
    status: 'ended',
  });
  assertEquals(ended.status, 200, JSON.stringify(ended.json));
  const programme = await rest(SERVICE_KEY, 'POST', 'programmes', {
    coach_id: COACH,
    client_id: CLIENT,
    title: 'Concurrency',
    starts_on: day(-5),
    ends_on: day(30),
    status: 'active',
  });
  assertEquals(programme.status, 201, JSON.stringify(programme.json));
  const item = await rest(coach, 'POST', 'programme_items', {
    programme_id: programme.json[0].id,
    practice_id: practice.json[0].id,
    cadence: 'daily',
    valid_from: day(-5),
  });
  assertEquals(item.status, 201, JSON.stringify(item.json));
  const itemId: string = item.json[0].id;

  const tick = (date: string, status: 'done' | 'partial', cgid: string) =>
    rest(client, 'POST', 'rpc/record_completion', {
      item: itemId,
      local_date: date,
      tz: 'UTC',
      status,
      completed_at: new Date().toISOString(),
      client_generated_id: cgid,
    });
  const rows = async (date: string) =>
    (
      await rest(
        client,
        'GET',
        `completions?programme_item_id=eq.${itemId}&scheduled_for=eq.${date}&select=id,status`,
      )
    ).json as { id: number; status: string }[];

  await t.step('twenty replays of one tick at once make one row', async () => {
    const cgid = crypto.randomUUID();
    const replies = await Promise.all(Array.from({ length: 20 }, () => tick(day(-1), 'done', cgid)));
    for (const r of replies) assertEquals(r.status, 200, JSON.stringify(r.json));
    const ids = new Set(replies.map((r) => r.json.id));
    assertEquals(ids.size, 1, 'every replay returns the same row');
    assertEquals(await rows(day(-1)), [{ id: [...ids][0], status: 'done' }]);
  });

  await t.step('ticks from several devices for the same day merge, and done wins', async () => {
    const statuses = [
      'partial',
      'done',
      'partial',
      'partial',
      'done',
      'partial',
      'partial',
      'partial',
    ] as const;
    const replies = await Promise.all(statuses.map((s) => tick(day(-2), s, crypto.randomUUID())));
    for (const r of replies) assertEquals(r.status, 200, JSON.stringify(r.json));
    const found = await rows(day(-2));
    assertEquals(found.length, 1);
    assertEquals(found[0]!.status, 'done');
  });

  await t.step('the coach ends the test programme again', async () => {
    const r = await rest(coach, 'PATCH', `programmes?id=eq.${programme.json[0].id}`, { status: 'ended' });
    assertEquals(r.status, 200, JSON.stringify(r.json));
  });
});
