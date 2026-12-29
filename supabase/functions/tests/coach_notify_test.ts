// Integration: coach-notify in Supabase Edge Runtime against the local stack (seeded), with a mock
// Resend on the host (test.env points RESEND_API_URL at host.docker.internal:54399). The seed's coach
// asks, with their own JWT, for a code to confirm another address: one email carries six digits to
// that address only, and the code confirms it through the RPC; then a test email goes there. A client
// is refused, and a stranger. Needs `supabase start`, `supabase db reset` and
// `supabase functions serve --env-file supabase/functions/test.env`. Asking again for the address
// already confirmed sends nothing. Leaves the coach on that address, everything off.
import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const FUNCTION = `${API}/functions/v1/coach-notify`;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const CRON_SECRET = 'local-test-cron-secret-0123456789abcdef';
const MOCK_PORT = 54399;
const COACH = '11111111-1111-4111-8111-000000000001';
const ANA = '11111111-1111-4111-8111-000000000101';
const OTHER = 'coach.updates@example.test';

interface Sent {
  idem: string | null;
  body: { to: string[]; subject: string; text: string };
}

async function call(body: unknown, token?: string, extra: Record<string, string> = {}) {
  const res = await fetch(FUNCTION, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      apikey: ANON_KEY,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...extra,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function rpc(name: string, token: string, args: unknown) {
  const res = await fetch(`${API}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => null);
  assert(res.ok, `${name}: ${res.status} ${JSON.stringify(body)}`);
  return body;
}

Deno.test(
  'coach-notify emails a code to the address asked for, and a test once it is confirmed',
  async (t) => {
    assert(ANON_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET');
    const sent: Sent[] = [];
    const mock = Deno.serve({ hostname: '0.0.0.0', port: MOCK_PORT, onListen: () => {} }, async (req) => {
      sent.push({ idem: req.headers.get('idempotency-key'), body: await req.json() });
      return Response.json({ id: crypto.randomUUID() });
    });
    const coach = await jwt(COACH, 'aal2');
    try {
      await t.step('a stranger, a wrong secret and a client are refused', async () => {
        assertEquals((await call({ action: 'test' })).status, 401);
        assertEquals(
          (await call({}, undefined, { 'x-cron-secret': 'wrong-secret-wrong-secret-wrong-secret' })).status,
          401,
        );
        const client = await call({ action: 'code', address: OTHER }, await jwt(ANA, 'aal2'));
        assertEquals(client.status, 403, JSON.stringify(client.body));
        const aal1 = await call({ action: 'code', address: OTHER }, await jwt(COACH, 'aal1'));
        assertEquals(aal1.status, 403, JSON.stringify(aal1.body));
        assertEquals(sent.length, 0);
      });

      await t.step('the coach asks for a code: one email, to that address only', async () => {
        const res = await call({ action: 'code', address: OTHER }, coach);
        assertEquals(res.status, 200, JSON.stringify(res.body));
        assertEquals(res.body, { result: 'sent' });
        assertEquals(sent.length, 1);
        assertEquals(sent[0]?.body.to, [OTHER]);
        assertMatch(sent[0]?.idem ?? '', new RegExp(`^coach-code/${COACH}/\\d+$`));
      });

      await t.step('the code confirms the address', async () => {
        const code = /\b(\d{6})\b/.exec(sent[0]?.body.text ?? '')?.[1];
        assert(code, 'a six-digit code in the email');
        assertEquals(await rpc('confirm_coach_email', coach, { code }), 'confirmed');
        const [settings] = await rpc('coach_email_settings', coach, {});
        assertEquals(settings.address, OTHER);
      });

      await t.step('a test email goes to the confirmed address', async () => {
        const res = await call({ action: 'test' }, coach);
        assertEquals(res.status, 200, JSON.stringify(res.body));
        assertEquals(sent.length, 2);
        assertEquals(sent[1]?.body.to, [OTHER]);
      });

      await t.step('the address already confirmed needs no code: nothing is sent', async () => {
        const res = await call({ action: 'code', address: OTHER }, coach);
        assertEquals(res.status, 200, JSON.stringify(res.body));
        assertEquals(res.body, { result: 'confirmed' });
        assertEquals(sent.length, 2);
      });

      await t.step('the cron secret runs the queue (nothing waiting)', async () => {
        const res = await call({}, undefined, { 'x-cron-secret': CRON_SECRET });
        assertEquals(res.status, 200, JSON.stringify(res.body));
        assertEquals(sent.length, 2);
      });
    } finally {
      await rpc('set_coach_email_settings', coach, {
        daily_digest: false,
        digest_time: '07:30',
        on_first_signin: false,
        on_setup_done: false,
      });
      await mock.shutdown();
    }
  },
);
