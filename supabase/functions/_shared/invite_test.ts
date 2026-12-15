import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import {
  handleInvite,
  type InviteDeps,
  type InviteInput,
  type OutgoingEmail,
  type RpcResult,
} from './invite.ts';

const BODY = { email: ' Nia@Example.TEST ', full_name: 'Nia Okafor', locale: 'es', timezone: 'Asia/Kolkata' };
const INVITED: RpcResult = {
  result: 'invited',
  client_id: '00000000-0000-4000-8000-0000000000b1',
  full_name: 'Nia Okafor',
  locale: 'es',
  invited_at: '2026-12-15T09:00:00.123+00:00',
};

type Rpc = Awaited<ReturnType<InviteDeps['inviteRpc']>>;

function fakes(rpcAnswers: Rpc[], opts: { createError?: string; sendOk?: boolean } = {}) {
  const calls = {
    rpc: [] as InviteInput[],
    create: [] as string[],
    sent: [] as OutgoingEmail[],
    logs: [] as string[],
  };
  const deps: InviteDeps = {
    inviteRpc: (input) => {
      calls.rpc.push(input);
      return Promise.resolve(rpcAnswers.shift() ?? { data: null, error: { code: 'XX000' } });
    },
    createUser: (email) => {
      calls.create.push(email);
      return Promise.resolve({ error: opts.createError ? { code: opts.createError } : null });
    },
    sendEmail: (email) => {
      calls.sent.push(email);
      return Promise.resolve(opts.sendOk ?? true);
    },
    appUrl: 'https://app.grantrogerswellness.com',
    allowedOrigins: ['https://app.grantrogerswellness.com', 'http://localhost:5173'],
    log: (m) => calls.logs.push(m),
  };
  return { deps, calls };
}

const post = (body: unknown, auth = 'Bearer coach.jwt') =>
  new Request('http://local/invite-client', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

Deno.test('a new client: account created after Postgres allows it, then invited and emailed', async () => {
  const { deps, calls } = fakes([
    { data: { result: 'no_user' }, error: null },
    { data: INVITED, error: null },
  ]);
  const res = await handleInvite(post(BODY), deps);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {
    result: 'invited',
    client_id: INVITED.client_id,
    full_name: INVITED.full_name,
    locale: INVITED.locale,
    email: 'sent',
  });
  assertEquals(calls.create, ['nia@example.test']);
  assertEquals(calls.rpc.length, 2);
  assertEquals(calls.rpc[0]!.email, 'nia@example.test');
  assertEquals(calls.sent.length, 1);
  const mail = calls.sent[0]!;
  assertEquals(mail.to, 'nia@example.test');
  assertEquals(mail.subject, 'Tu invitación de Grant Rogers Wellness');
  assertStringIncludes(mail.text, 'https://app.grantrogerswellness.com/join#email=nia%40example.test');
  assert(mail.idempotencyKey.startsWith(`invite/${INVITED.client_id}/${INVITED.invited_at}/`));
  assert(/\/[0-9a-f]{12}$/.test(mail.idempotencyKey), mail.idempotencyKey);
  assertEquals(res.headers.get('access-control-allow-origin'), 'https://app.grantrogerswellness.com');
  assertEquals(res.headers.get('cache-control'), 'no-store');
});

Deno.test(
  'an existing account (or a lost race to create it) is invited without a second account',
  async () => {
    const { deps, calls } = fakes(
      [
        { data: { result: 'no_user' }, error: null },
        { data: { ...INVITED, result: 'resent' }, error: null },
      ],
      { createError: 'email_exists' },
    );
    const res = await handleInvite(post(BODY), deps);
    assertEquals(res.status, 200);
    assertEquals((await res.json()).result, 'resent');
    assertEquals(calls.sent.length, 1);
  },
);

Deno.test('a re-invite of a known client never calls createUser', async () => {
  const { deps, calls } = fakes([{ data: { ...INVITED, result: 'resent' }, error: null }]);
  const res = await handleInvite(post(BODY), deps);
  assertEquals(res.status, 200);
  assertEquals(calls.create, []);
});

Deno.test(
  'a caller Postgres refuses (not the coach, or no TOTP) gets 403 and nothing is created',
  async () => {
    const { deps, calls } = fakes([{ data: null, error: { code: '42501' } }]);
    const res = await handleInvite(post(BODY), deps);
    assertEquals(res.status, 403);
    assertEquals(await res.json(), { error: 'forbidden' });
    assertEquals(calls.create, []);
    assertEquals(calls.sent, []);
  },
);

Deno.test('details Postgres rejects give 400', async () => {
  const { deps, calls } = fakes([{ data: null, error: { code: '22023' } }]);
  const res = await handleInvite(post(BODY), deps);
  assertEquals(res.status, 400);
  assertEquals(calls.create, []);
});

Deno.test('clients that cannot be invited give 409 with the reason, and no email', async () => {
  for (const result of ['active', 'ended', 'not_client', 'linked_elsewhere'] as const) {
    const { deps, calls } = fakes([{ data: { result }, error: null }]);
    const res = await handleInvite(post(BODY), deps);
    assertEquals(res.status, 409, result);
    assertEquals(await res.json(), { error: result });
    assertEquals(calls.sent, [], result);
  }
});

Deno.test('a failed email still reports the invite, so the coach can resend', async () => {
  const { deps } = fakes([{ data: INVITED, error: null }], { sendOk: false });
  const res = await handleInvite(post(BODY), deps);
  assertEquals(res.status, 200);
  assertEquals((await res.json()).email, 'failed');
});

Deno.test(
  'createUser failing for another reason gives 500 when there is still no account, and no email',
  async () => {
    const { deps, calls } = fakes(
      [
        { data: { result: 'no_user' }, error: null },
        { data: { result: 'no_user' }, error: null },
      ],
      { createError: 'unexpected_failure' },
    );
    const res = await handleInvite(post(BODY), deps);
    assertEquals(res.status, 500);
    assertEquals(calls.rpc.length, 2);
    assertEquals(calls.sent, []);
  },
);

Deno.test('createUser losing a race (Auth answers 500) still invites once the account exists', async () => {
  const { deps, calls } = fakes(
    [
      { data: { result: 'no_user' }, error: null },
      { data: { ...INVITED, result: 'resent' }, error: null },
    ],
    { createError: '500' },
  );
  const res = await handleInvite(post(BODY), deps);
  assertEquals(res.status, 200);
  assertEquals(calls.sent.length, 1);
});

Deno.test('an account still missing after createUser gives 500', async () => {
  const { deps } = fakes([
    { data: { result: 'no_user' }, error: null },
    { data: { result: 'no_user' }, error: null },
  ]);
  assertEquals((await handleInvite(post(BODY), deps)).status, 500);
});

Deno.test('other database errors give 500', async () => {
  const { deps } = fakes([{ data: null, error: { code: '57014' } }]);
  assertEquals((await handleInvite(post(BODY), deps)).status, 500);
});

Deno.test('malformed requests are refused before any database call', async () => {
  const bad: unknown[] = [
    'not json',
    null,
    [],
    {},
    { ...BODY, email: 42 },
    { ...BODY, full_name: '' },
    { ...BODY, locale: undefined },
    { ...BODY, timezone: 'x'.repeat(321) },
  ];
  for (const body of bad) {
    const { deps, calls } = fakes([]);
    const res = await handleInvite(post(body as string), deps);
    assertEquals(res.status, 400, JSON.stringify(body));
    assertEquals(calls.rpc, []);
  }
});

Deno.test('no bearer token gives 401; other methods 405; preflight answers', async () => {
  const { deps, calls } = fakes([]);
  assertEquals((await handleInvite(post(BODY, ''), deps)).status, 401);
  assertEquals((await handleInvite(post(BODY, 'Basic abc'), deps)).status, 401);
  assertEquals((await handleInvite(new Request('http://local/invite-client'), deps)).status, 405);
  const pre = await handleInvite(new Request('http://local/invite-client', { method: 'OPTIONS' }), deps);
  assertEquals(pre.status, 204);
  assertEquals(pre.headers.get('access-control-allow-origin'), 'https://app.grantrogerswellness.com');
  assertStringIncludes(pre.headers.get('access-control-allow-headers') ?? '', 'authorization');
  assertEquals(calls.rpc, []);
});

Deno.test('logs never contain the address or the name', async () => {
  const { deps, calls } = fakes([{ data: { result: 'no_user' }, error: null }], {
    createError: 'unexpected_failure',
  });
  await handleInvite(post(BODY), deps);
  const { deps: d2, calls: c2 } = fakes([{ data: null, error: { code: 'XX000' } }]);
  await handleInvite(post(BODY), d2);
  const logs = [...calls.logs, ...c2.logs].join('\n');
  assert(logs.length > 0);
  for (const secret of ['nia', 'Nia', 'example', 'Okafor']) assert(!logs.includes(secret), secret);
});

Deno.test('CORS echoes an allowed origin and never a stranger', async () => {
  const { deps } = fakes([]);
  const preflight = (origin: string) =>
    handleInvite(new Request('http://local/invite-client', { method: 'OPTIONS', headers: { origin } }), deps);
  assertEquals(
    (await preflight('http://localhost:5173')).headers.get('access-control-allow-origin'),
    'http://localhost:5173',
  );
  assertEquals(
    (await preflight('https://evil.example')).headers.get('access-control-allow-origin'),
    'https://app.grantrogerswellness.com',
  );
});

Deno.test('an address Auth rejects is the coach’s typo (400), not a server fault', async () => {
  for (const code of ['email_address_invalid', 'validation_failed']) {
    const { deps, calls } = fakes([{ data: { result: 'no_user' }, error: null }], { createError: code });
    const res = await handleInvite(post(BODY), deps);
    assertEquals(res.status, 400, code);
    assertEquals(calls.rpc.length, 1);
  }
});

Deno.test('a token PostgREST refuses gives 401', async () => {
  const { deps } = fakes([{ data: null, error: { code: 'PGRST301' } }]);
  assertEquals((await handleInvite(post(BODY), deps)).status, 401);
});

Deno.test('the same invite repeats its key; a corrected name or language changes it', async () => {
  const key = async (answer: RpcResult) => {
    const { deps, calls } = fakes([{ data: answer, error: null }]);
    await handleInvite(post(BODY), deps);
    return calls.sent[0]!.idempotencyKey;
  };
  const first = await key(INVITED);
  assertEquals(await key({ ...INVITED, result: 'resent' }), first);
  assert((await key({ ...INVITED, full_name: 'Nia Okafor-Bell' })) !== first);
  assert((await key({ ...INVITED, locale: 'en' })) !== first);
});
