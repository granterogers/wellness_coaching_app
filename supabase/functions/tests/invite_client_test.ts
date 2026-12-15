// Integration: invite-client in Supabase Edge Runtime against the local stack (seeded), with a
// mock Resend on the host. Needs `supabase start`, `supabase db reset` (seed) and
// `supabase functions serve --env-file supabase/functions/test.env`, which points RESEND_API_URL at
// host.docker.internal:54399. Tokens are minted with the local stack's JWT secret (from
// `supabase status -o env`); the coach and clients are the seed's.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';

const API = Deno.env.get('SUPABASE_API_URL') ?? 'http://127.0.0.1:54321';
const FUNCTION = `${API}/functions/v1/invite-client`;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const JWT_SECRET = Deno.env.get('SUPABASE_JWT_SECRET') ?? '';
const MOCK_PORT = 54399;

const COACH = '11111111-1111-4111-8111-000000000001';
const ACTIVE_CLIENT = '11111111-1111-4111-8111-000000000101';

const b64url = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === 'string' ? bytes : String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

async function jwt(sub: string, aal: 'aal1' | 'aal2'): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(
    JSON.stringify({
      sub,
      aal,
      role: 'authenticated',
      aud: 'authenticated',
      iat: now,
      exp: now + 600,
      session_id: crypto.randomUUID(),
    }),
  );
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(JWT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${head}.${body}`)),
  );
  return `${head}.${body}.${b64url(sig)}`;
}

type Sent = {
  auth: string | null;
  idem: string | null;
  body: { to: string[]; subject: string; text: string; html: string };
};

function mockResend() {
  const sent: Sent[] = [];
  const server = Deno.serve({ hostname: '0.0.0.0', port: MOCK_PORT, onListen: () => {} }, async (req) => {
    const body = await req.json();
    sent.push({ auth: req.headers.get('authorization'), idem: req.headers.get('idempotency-key'), body });
    if (body.to.some((t: string) => t.startsWith('bounce'))) return new Response('{}', { status: 500 });
    return Response.json({ id: crypto.randomUUID() });
  });
  return { sent, server };
}

async function invite(token: string, body: Record<string, unknown>) {
  const res = await fetch(FUNCTION, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, apikey: ANON_KEY },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function accountExists(email: string): Promise<boolean> {
  const res = await fetch(`${API}/auth/v1/admin/users?page=1&per_page=1000`, {
    headers: { authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY },
  });
  const { users } = await res.json();
  return users.some((u: { email: string }) => u.email === email);
}

async function link(clientId: string) {
  const res = await fetch(
    `${API}/rest/v1/coach_clients?client_id=eq.${clientId}&select=status,started_on,ends_on`,
    { headers: { authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY } },
  );
  return await res.json();
}

const fresh = (prefix = 'invitee') => `${prefix}-${crypto.randomUUID().slice(0, 8)}@example.test`;
const details = (email: string) => ({
  email,
  full_name: 'Nia Okafor',
  locale: 'es',
  timezone: 'Asia/Kolkata',
});

Deno.test('invite-client in Edge Runtime', async (t) => {
  assert(
    ANON_KEY && SERVICE_KEY && JWT_SECRET,
    'set SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_JWT_SECRET',
  );
  const mock = mockResend();
  try {
    const coach = await jwt(COACH, 'aal2');

    await t.step(
      'the coach at AAL2 invites a new client: account, invite and one Spanish email',
      async (s) => {
        const email = fresh();
        const r = await invite(coach, details(email));
        assertEquals(r.status, 200, JSON.stringify(r.json));
        assertEquals(r.json.result, 'invited');
        assertEquals(r.json.email, 'sent');
        assert(await accountExists(email));
        assertEquals(await link(r.json.client_id), [{ status: 'invited', started_on: null, ends_on: null }]);
        const mails = mock.sent.filter((m) => m.body.to[0] === email);
        assertEquals(mails.length, 1);
        assertEquals(mails[0]!.auth, 'Bearer local-test-only');
        assertEquals(mails[0]!.body.subject, 'Tu invitación de Grant Rogers Wellness');
        assertStringIncludes(
          mails[0]!.body.text,
          `http://localhost:4173/join#email=${encodeURIComponent(email)}`,
        );
        assertStringIncludes(mails[0]!.idem ?? '', `invite/${r.json.client_id}/`);

        await s.step(
          'inviting again at once resends with the same idempotency key (Resend sends once)',
          async () => {
            const again = await invite(coach, details(email.toUpperCase()));
            assertEquals(again.status, 200, JSON.stringify(again.json));
            assertEquals(again.json.result, 'resent');
            assertEquals(again.json.client_id, r.json.client_id);
            assertEquals((await link(r.json.client_id)).length, 1);
            const all = mock.sent.filter((m) => m.body.to[0] === email);
            assertEquals(all.length, 2);
            assertEquals(all[0]!.idem, all[1]!.idem, 'a repeat within a minute keeps the key');
          },
        );
      },
    );

    await t.step(
      'a double click (two requests at once) gives one invite and one idempotency key',
      async () => {
        const email = fresh('double');
        const [a, b] = await Promise.all([invite(coach, details(email)), invite(coach, details(email))]);
        assertEquals([a.status, b.status], [200, 200], JSON.stringify([a.json, b.json]));
        assertEquals(a.json.client_id, b.json.client_id);
        assertEquals((await link(a.json.client_id)).length, 1);
        const keys = mock.sent.filter((m) => m.body.to[0] === email).map((m) => m.idem);
        assertEquals(keys.length, 2);
        assertEquals(keys[0], keys[1], 'Resend sends one email for a repeated key');
      },
    );

    await t.step('a coach without TOTP is refused before any account is created', async () => {
      const email = fresh('aal1');
      const r = await invite(await jwt(COACH, 'aal1'), details(email));
      assertEquals(r.status, 403);
      assertEquals(await accountExists(email), false);
    });

    await t.step('a client is refused before any account is created', async () => {
      const email = fresh('client');
      const r = await invite(await jwt(ACTIVE_CLIENT, 'aal2'), details(email));
      assertEquals(r.status, 403);
      assertEquals(await accountExists(email), false);
    });

    await t.step('the anon key alone is refused', async () => {
      const email = fresh('anon');
      const r = await invite(ANON_KEY, details(email));
      assertEquals(r.status, 403);
      assertEquals(await accountExists(email), false);
    });

    await t.step('a forged token is refused at the gateway', async () => {
      const forged = (await jwt(COACH, 'aal2')).replace(/\.[^.]+$/, '.AAAA');
      assertEquals((await invite(forged, details(fresh('forged')))).status, 401);
    });

    await t.step('an active client is reported and not emailed', async () => {
      const before = mock.sent.length;
      const r = await invite(coach, details('ana.london@example.test'));
      assertEquals(r.status, 409);
      assertEquals(r.json, { error: 'active' });
      assertEquals(mock.sent.length, before);
    });

    await t.step('bad details are refused, with no account created', async () => {
      const email = fresh('bad');
      const r = await invite(coach, { ...details(email), timezone: 'Mars/Olympus' });
      assertEquals(r.status, 400);
      assertEquals(await accountExists(email), false);
    });

    await t.step('an email Resend refuses still leaves the invite, reported as failed', async () => {
      const r = await invite(coach, details(fresh('bounce')));
      assertEquals(r.status, 200, JSON.stringify(r.json));
      assertEquals(r.json.email, 'failed');
      assertEquals(await link(r.json.client_id), [{ status: 'invited', started_on: null, ends_on: null }]);
    });
  } finally {
    await mock.server.shutdown();
  }
});
