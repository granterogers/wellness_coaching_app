// Integration: the push-selftest function, running in Supabase Edge Runtime (Docker), encrypts and
// delivers a push to a receiver on the host, which decrypts it. Needs `supabase start` and
// `supabase functions serve --env-file supabase/functions/test.env` (JWT verification stays on: the
// test sends the local stack's anon key from `supabase status -o env` as SUPABASE_ANON_KEY).
// PUSH_RECEIVER_HOST must be an address the edge-runtime container can reach (the Docker gateway).
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { fakeUserAgent, pushService, verifyVapid } from '../_shared/testing/push_receiver.ts';

const FUNCTIONS_URL = Deno.env.get('FUNCTIONS_URL') ?? 'http://127.0.0.1:54321/functions/v1';
const HOST = Deno.env.get('PUSH_RECEIVER_HOST') ?? '172.17.0.1';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

Deno.test('Edge Runtime sends a decryptable push (negrel/webpush spike)', async () => {
  const ua = await fakeUserAgent();
  const rx = pushService({ hostname: '0.0.0.0' });
  try {
    const res = await fetch(`${FUNCTIONS_URL}/push-selftest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ANON_KEY}`, apikey: ANON_KEY },
      body: JSON.stringify({ endpoint: `http://${HOST}:${rx.port}/push/selftest`, keys: ua.keys }),
    });
    const text = await res.text();
    assertEquals(res.status, 200, text);
    const out = JSON.parse(text);
    assertEquals(out.result, { ok: true, gone: false, status: 201 });
    console.log(`edge runtime push: ${out.ms} ms wall clock`);
    assertEquals(rx.received.length, 1);
    await verifyVapid(
      rx.received[0]!.headers.get('authorization'),
      `http://${HOST}:${rx.port}`,
      'mailto:selftest@example.com',
    );
    const json = JSON.parse(await ua.decrypt(rx.received[0]!.body));
    assertEquals(json.notification.lang, 'es');
    assertEquals(json.notification.navigate, 'https://app.grantrogerswellness.com/today');
    assert(out.payload === JSON.stringify(json));
  } finally {
    await rx.server.shutdown();
  }
});
