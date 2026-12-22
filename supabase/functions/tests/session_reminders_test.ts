// Integration: session-reminders in Supabase Edge Runtime against the local stack (seeded), with a
// mock Resend on the host (test.env points RESEND_API_URL at host.docker.internal:54399). The seed's
// coach adds a session for Ana 23½ hours from now, as the app would; one run emails Ana its 24-hour
// reminder, through Resend, once. Needs `supabase start`, `supabase db reset` and
// `supabase functions serve --env-file supabase/functions/test.env`. Leaves the session cancelled.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { jwt } from './_auth.ts';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const FUNCTION = `${API}/functions/v1/session-reminders`;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const CRON_SECRET = 'local-test-cron-secret-0123456789abcdef';
const MOCK_PORT = 54399;
const COACH = '11111111-1111-4111-8111-000000000001';
const ANA = '11111111-1111-4111-8111-000000000101';

interface Sent {
  idem: string | null;
  body: { to: string[]; subject: string; text: string };
}

const call = (extra: Record<string, string> = {}, method = 'POST') =>
  fetch(FUNCTION, { method, headers: { 'content-type': 'application/json', ...extra } });

async function asCoach(path: string, init: RequestInit) {
  const res = await fetch(`${API}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${await jwt(COACH, 'aal2')}`,
      'content-type': 'application/json',
      prefer: 'return=representation',
    },
  });
  const body = await res.json().catch(() => null);
  assert(res.ok, `${path}: ${res.status} ${JSON.stringify(body)}`);
  return body;
}

Deno.test('session-reminders emails a client their session’s 24-hour reminder, once', async (t) => {
  assert(ANON_KEY && Deno.env.get('SUPABASE_JWT_SECRET'), 'set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET');
  const sent: Sent[] = [];
  const mock = Deno.serve({ hostname: '0.0.0.0', port: MOCK_PORT, onListen: () => {} }, async (req) => {
    sent.push({ idem: req.headers.get('idempotency-key'), body: await req.json() });
    return Response.json({ id: crypto.randomUUID() });
  });
  const start = new Date(Date.now() + 23.5 * 3_600_000);
  start.setUTCSeconds(0, 0);
  const [session] = await asCoach('sessions', {
    method: 'POST',
    body: JSON.stringify({
      coach_id: COACH,
      client_id: ANA,
      starts_at: start.toISOString(),
      ends_at: new Date(start.getTime() + 3_600_000).toISOString(),
      meeting_url: 'https://meet.example.test/session-reminders',
    }),
  });
  const key = `session/${session.id}/session_24h/${ANA}/${start.getTime()}`;
  try {
    await t.step('without the secret, or with GET: refused', async () => {
      const tries: Record<string, string>[] = [
        {},
        { 'x-cron-secret': 'wrong-secret-wrong-secret-wrong-secret' },
      ];
      for (const extra of tries) {
        const res = await call(extra);
        await res.body?.cancel();
        assertEquals(res.status, 401);
      }
      const get = await call({ 'x-cron-secret': CRON_SECRET }, 'GET');
      await get.body?.cancel();
      assertEquals(get.status, 405);
      assertEquals(sent.length, 0);
    });

    await t.step('with the secret: Ana gets one email, in her language, with the link', async () => {
      const res = await call({ 'x-cron-secret': CRON_SECRET });
      const body = await res.json();
      assertEquals(res.status, 200, JSON.stringify(body));
      const mine = sent.filter((s) => s.idem === key);
      assertEquals(mine.length, 1, JSON.stringify(sent.map((s) => s.idem)));
      const email = mine[0]?.body;
      assertEquals(email?.to, ['ana.london@example.test']);
      assert(/^(Your session|Tu sesión)/.test(email?.subject ?? ''), email?.subject);
      assertStringIncludes(email?.text ?? '', 'https://meet.example.test/session-reminders');
    });

    await t.step('the next run sends it no more', async () => {
      const res = await call({ 'x-cron-secret': CRON_SECRET });
      await res.body?.cancel();
      assertEquals(res.status, 200);
      assertEquals(sent.filter((s) => s.idem === key).length, 1);
    });
  } finally {
    await asCoach(`sessions?id=eq.${session.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'cancelled' }),
    });
    await mock.shutdown();
  }
});
