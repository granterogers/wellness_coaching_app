import { assert, assertEquals } from 'jsr:@std/assert@1';
import { DEFAULT_FROM, makeResendSender, RESEND_API, resendApiUrl } from './resend.ts';

const env = (vars: Record<string, string>) => ({ get: (k: string) => vars[k] });
const EMAIL = {
  to: 'nia@example.test',
  subject: 'S',
  html: '<p>H</p>',
  text: 'T',
  idempotencyKey: 'invite/x/1',
};

Deno.test('the mock URL is honoured only on a local Supabase', () => {
  assertEquals(
    resendApiUrl(env({ RESEND_API_URL: 'http://host.docker.internal:9/', SUPABASE_URL: 'http://kong:8000' })),
    'http://host.docker.internal:9',
  );
  assertEquals(
    resendApiUrl(env({ RESEND_API_URL: 'http://evil.example', SUPABASE_URL: 'https://x.supabase.co' })),
    RESEND_API,
  );
  assertEquals(resendApiUrl(env({ SUPABASE_URL: 'http://kong:8000' })), RESEND_API);
});

Deno.test('sends one request with the key, idempotency key and message', async () => {
  const seen: Request[] = [];
  const send = makeResendSender(
    env({ RESEND_API_KEY: 'k', SUPABASE_URL: 'https://x.supabase.co', EMAIL_REPLY_TO: 'coach@example.test' }),
    (input, init) => {
      seen.push(new Request(input, init));
      return Promise.resolve(new Response('{"id":"1"}', { status: 200 }));
    },
    () => {},
  );
  assertEquals(await send(EMAIL), true);
  assertEquals(seen.length, 1);
  const req = seen[0]!;
  assertEquals(req.url, `${RESEND_API}/emails`);
  assertEquals(req.headers.get('authorization'), 'Bearer k');
  assertEquals(req.headers.get('idempotency-key'), 'invite/x/1');
  assertEquals(await req.json(), {
    from: DEFAULT_FROM,
    to: ['nia@example.test'],
    subject: 'S',
    html: '<p>H</p>',
    text: 'T',
    reply_to: 'coach@example.test',
  });
});

Deno.test('no key, an error status or a network failure report false and log no address', async () => {
  const logs: string[] = [];
  const log = (m: string) => logs.push(m);
  assertEquals(await makeResendSender(env({}), () => Promise.reject(new Error('unused')), log)(EMAIL), false);
  assertEquals(
    await makeResendSender(
      env({ RESEND_API_KEY: 'k' }),
      () => Promise.resolve(new Response('no', { status: 422 })),
      log,
    )(EMAIL),
    false,
  );
  assertEquals(
    await makeResendSender(
      env({ RESEND_API_KEY: 'k' }),
      () => Promise.reject(new TypeError('down')),
      log,
    )(EMAIL),
    false,
  );
  assertEquals(logs.length, 3);
  assert(!logs.join('\n').includes('nia'));
});
