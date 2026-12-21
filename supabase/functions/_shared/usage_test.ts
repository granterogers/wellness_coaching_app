import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { counted, countingSent, makeUsageCounter, type UsageKind } from './usage.ts';

const WAIT = null; // no runtime to keep work alive: wait for the count

const env = (vars: Record<string, string>) => ({ get: (k: string) => vars[k] });
const CONFIGURED = { SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_SERVICE_ROLE_KEY: 'service' };

Deno.test('a count is one call to note_usage with the service key, the kind and the name only', async () => {
  const seen: Request[] = [];
  const count = makeUsageCounter(env(CONFIGURED), (input, init) => {
    seen.push(new Request(input, init));
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  await count('function', 'invite-client');
  assertEquals(seen.length, 1);
  const req = seen[0]!;
  assertEquals(req.url, 'https://x.supabase.co/rest/v1/rpc/note_usage');
  assertEquals(req.method, 'POST');
  assertEquals(req.headers.get('apikey'), 'service');
  assertEquals(req.headers.get('authorization'), 'Bearer service');
  assertEquals(await req.json(), { kind: 'function', name: 'invite-client' });
});

Deno.test('a count that fails or cannot connect is logged as a status and never throws', async () => {
  const logs: string[] = [];
  const refused = makeUsageCounter(
    env(CONFIGURED),
    () => Promise.resolve(new Response('{"code":"42501"}', { status: 403 })),
    (m) => logs.push(m),
  );
  await refused('email', 'invite');
  const down = makeUsageCounter(
    env(CONFIGURED),
    () => Promise.reject(new TypeError('offline')),
    (m) => logs.push(m),
  );
  await down('email', 'invite');
  assertEquals(logs, ['usage: 403', 'usage: unreachable']);
});

Deno.test('without a URL or key nothing is sent', async () => {
  const logs: string[] = [];
  let calls = 0;
  const fetchImpl = () => {
    calls++;
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  await makeUsageCounter(env({ SUPABASE_URL: 'https://x.supabase.co' }), fetchImpl, (m) => logs.push(m))(
    'function',
    'x',
  );
  await makeUsageCounter(env({ SUPABASE_SERVICE_ROLE_KEY: 'k' }), fetchImpl, (m) => logs.push(m))(
    'function',
    'x',
  );
  assertEquals(calls, 0);
  assertEquals(logs, ['usage: not configured', 'usage: not configured']);
});

Deno.test('every call is counted once, answered by the handler, and the count is waited for', async () => {
  const order: string[] = [];
  const count = async (kind: UsageKind, name: string) => {
    order.push(`count ${kind} ${name}`);
    await new Promise((r) => setTimeout(r, 5));
    order.push('counted');
  };
  const serve = counted(
    'voice-note-url',
    count,
    () => {
      order.push('handled');
      return new Response('ok', { status: 201 });
    },
    WAIT,
  );
  const res = await serve(new Request('https://f.example/voice-note-url', { method: 'OPTIONS' }));
  assertEquals(res.status, 201);
  assertEquals(order, ['count function voice-note-url', 'handled', 'counted']);
});

Deno.test('a handler that throws is still counted, and its error goes on', async () => {
  const counts: string[] = [];
  const serve = counted(
    'delete-account',
    (_k, name) => {
      counts.push(name);
      return Promise.resolve();
    },
    () => Promise.reject(new Error('boom')),
    WAIT,
  );
  await assertRejects(() => serve(new Request('https://f.example/delete-account')), Error, 'boom');
  assertEquals(counts, ['delete-account']);
});

Deno.test('only emails accepted for sending are counted', async () => {
  const counts: string[] = [];
  const count = (kind: UsageKind, name: string) => {
    counts.push(`${kind} ${name}`);
    return Promise.resolve();
  };
  let accept = true;
  const send = countingSent('invite', count, (_e: { to: string }) => Promise.resolve(accept), WAIT);
  assertEquals(await send({ to: 'a@example.test' }), true);
  accept = false;
  assertEquals(await send({ to: 'b@example.test' }), false);
  assertEquals(counts, ['email invite']);
});

Deno.test('on the runtime the count runs after the answer, which does not wait for it', async () => {
  const kept: Promise<void>[] = [];
  let release = () => {};
  const count = () => new Promise<void>((r) => (release = r));
  const serve = counted(
    'invite-client',
    count,
    () => new Response('ok'),
    (p) => kept.push(p),
  );
  const res = await serve(new Request('https://f.example/invite-client'));
  assertEquals(await res.text(), 'ok');
  assertEquals(kept.length, 1);
  release();
  await kept[0];
  const sent: Promise<void>[] = [];
  const send = countingSent(
    'invite',
    count,
    () => Promise.resolve(true),
    (p) => sent.push(p),
  );
  assertEquals(await send({}), true);
  assertEquals(sent.length, 1);
  release();
  await sent[0];
});

Deno.test('a counter that throws or rejects never fails the request', async () => {
  const rejects = () => Promise.reject(new Error('down'));
  const throws = (): Promise<void> => {
    throw new Error('broken');
  };
  for (const count of [rejects, throws]) {
    const res = await counted(
      'delete-account',
      count,
      () => new Response('ok'),
      WAIT,
    )(new Request('https://f.example/delete-account'));
    assertEquals(await res.text(), 'ok');
    assertEquals(await countingSent('invite', count, () => Promise.resolve(true), WAIT)({}), true);
  }
});

Deno.test('a count that hangs gives up at its timeout', async () => {
  const logs: string[] = [];
  const hangs: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    });
  const started = Date.now();
  await makeUsageCounter(env(CONFIGURED), hangs, (m) => logs.push(m), 50)('function', 'voice-note-url');
  assertEquals(logs, ['usage: unreachable']);
  assertEquals(Date.now() - started < 2_000, true);
});
