// Integration: ics (brief §11) against the local stack (seeded), served with
// `supabase functions serve --env-file supabase/functions/test.env`. A client turns a feed on and
// gets a link that a calendar app reads with no token at all; a new link stops the old one; turning
// it off stops both; nobody else's token works.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const feedUrl = (token: string) => `${API}/functions/v1/ics/${token}.ics`;

// Seeded, active.
const ANA = '11111111-1111-4111-8111-000000000101';

async function rpc(user: string, name: string): Promise<unknown> {
  const res = await fetch(`${API}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await jwt(user, 'aal1')}`,
      apikey: ANON_KEY,
      'content-type': 'application/json',
    },
    body: '{}',
  });
  assert(res.ok, `${name} ${res.status}`);
  return await res.json().catch(() => null);
}

/** What a calendar app gets: no Authorization header, no apikey. */
async function read(token: string) {
  const res = await fetch(feedUrl(token));
  return {
    status: res.status,
    type: res.headers.get('content-type'),
    cache: res.headers.get('cache-control'),
    body: await res.text(),
  };
}

Deno.test(
  'a calendar app reads the client’s feed by its link alone, until a new link or turning it off',
  async () => {
    const first = (await rpc(ANA, 'create_my_calendar_feed')) as string;
    assert(/^[A-Za-z0-9_-]{43}$/.test(first));
    const got = await read(first);
    assertEquals(
      [got.status, got.type, got.cache],
      [200, 'text/calendar; charset=utf-8', 'private, max-age=900'],
    );
    assert(got.body.startsWith('BEGIN:VCALENDAR\r\n') && got.body.endsWith('END:VCALENDAR\r\n'));
    assert(!got.body.includes('Ana'), 'generic: no names');

    const second = (await rpc(ANA, 'create_my_calendar_feed')) as string;
    assertEquals((await read(first)).status, 404, 'a new link stops the old one');
    assertEquals((await read(second)).status, 200);

    await rpc(ANA, 'revoke_my_calendar_feed');
    assertEquals((await read(second)).status, 404, 'turned off');
    assertEquals(await rpc(ANA, 'my_calendar_feed'), null);
  },
);

Deno.test('a token no feed has, or a malformed one, is simply not found', async () => {
  const random = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  assertEquals((await read(random)).status, 404);
  assertEquals((await read('short')).status, 404);
});
