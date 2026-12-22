import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { calendlyRest } from './calendly_rest.ts';

const EV = 'https://api.calendly.com/scheduled_events/EV1';

/** Runs `fn` with fetch answering `body` (status `status`), and returns what was asked. */
async function withFetch<T>(status: number, body: unknown, fn: () => Promise<T>) {
  const original = globalThis.fetch;
  const asked: { url: string; body: unknown; auth: string | null }[] = [];
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    asked.push({
      url: String(input),
      body: JSON.parse(String(init?.body)),
      auth: new Headers(init?.headers).get('authorization'),
    });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as typeof fetch;
  try {
    return { result: await fn(), asked };
  } finally {
    globalThis.fetch = original;
  }
}

const rest = () => calendlyRest('https://project.example.test/', 'service-key');

Deno.test('start reads calendly_sync_start: the link, what Postgres knows, and what to cancel', async () => {
  const { result, asked } = await withFetch(
    200,
    [
      {
        booking_url: 'https://calendly.com/c/coaching',
        event_type_uri: 'https://api.calendly.com/event_types/ET',
        known: {
          [EV]: { status: 'scheduled', starts_at: 'a', ends_at: 'b', meeting_url: null },
          bad: { status: 1 },
        },
        cancel: [EV, 42, null],
      },
    ],
    () => rest().start('coach-id'),
  );
  assertEquals(asked, [
    {
      url: 'https://project.example.test/rest/v1/rpc/calendly_sync_start',
      body: { coach: 'coach-id' },
      auth: 'Bearer service-key',
    },
  ]);
  assertEquals(result, {
    booking_url: 'https://calendly.com/c/coaching',
    event_type_uri: 'https://api.calendly.com/event_types/ET',
    known: { [EV]: { status: 'scheduled', starts_at: 'a', ends_at: 'b', meeting_url: null } },
    cancel: [EV],
  });
});

Deno.test('start: no cancel list (or not a list) means nothing to cancel; no link means null', async () => {
  for (const cancel of [undefined, 'x', { [EV]: true }]) {
    const { result } = await withFetch(
      200,
      [{ booking_url: 'https://calendly.com/c/coaching', event_type_uri: null, known: null, cancel }],
      () => rest().start('coach-id'),
    );
    assertEquals(result?.cancel, []);
  }
  assertEquals((await withFetch(200, [], () => rest().start('coach-id'))).result, null);
});

Deno.test('start fails by step and status only', async () => {
  await withFetch(500, { message: 'x@example.test' }, () =>
    assertRejects(() => rest().start('coach-id'), Error, 'start 500'),
  );
  await withFetch(200, { not: 'rows' }, () =>
    assertRejects(() => rest().start('coach-id'), Error, 'start 502'),
  );
});
