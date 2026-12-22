import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { CACHE, type Feed, handleIcs, renderFeed, restFeed, tokenFrom } from './ics.ts';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';
const URL_ = `https://project.example.test/functions/v1/ics/${TOKEN}.ics`;
const NOW = new Date('2026-12-22T09:00:00Z');
const U1 = '00000000-0000-4000-8047-000000000001';
const U2 = '00000000-0000-4000-8047-000000000005';
const FEED: Feed = {
  locale: 'en',
  sessions: [
    {
      uid: U1,
      starts_at: '2026-12-25T10:00:00+00:00',
      ends_at: '2026-12-25T10:50:00+00:00',
      meeting_url: 'https://meet.example.test/a',
    },
    {
      uid: U2,
      starts_at: '2026-12-30T17:30:00+00:00',
      ends_at: '2026-12-30T18:20:00+00:00',
      meeting_url: null,
    },
  ],
};

const get = (url = URL_, method = 'GET') => new Request(url, { method });
const quietly = async <T>(fn: () => Promise<T>) => {
  const logged: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => logged.push(a.join(' '));
  try {
    return { result: await fn(), logged };
  } finally {
    console.error = original;
  }
};

Deno.test('the token comes only from …/ics/{43 base64url characters}.ics', () => {
  assertEquals(tokenFrom(URL_), TOKEN);
  assertEquals(tokenFrom(`https://x.test/ics/${TOKEN}.ics?x=1`), TOKEN);
  for (const bad of [
    `https://x.test/ics/${TOKEN}`,
    `https://x.test/ics/${TOKEN.slice(1)}.ics`,
    `https://x.test/ics/${TOKEN}A.ics`,
    `https://x.test/ics/${TOKEN.slice(1)}=.ics`,
    `https://x.test/ics/${TOKEN.slice(1)}%2F.ics`,
    `https://x.test/other/${TOKEN}.ics`,
  ]) {
    assertEquals(tokenFrom(bad), null, bad);
  }
});

Deno.test('a feed: generic titles, UTC times, the joining link, stable UIDs, CRLF lines', () => {
  const ics = renderFeed(FEED, NOW);
  assert(ics.endsWith('\r\n') && !/[^\r]\n/.test(ics), 'CRLF line ends only');
  const lines = ics.split('\r\n');
  assertEquals(lines.slice(0, 8), [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GR Wellness//Sessions//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:GR Wellness sessions',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ]);
  assertEquals(lines.slice(8, 18), [
    'BEGIN:VEVENT',
    `UID:${U1}@grantrogerswellness.com`,
    'DTSTAMP:20261222T090000Z',
    'DTSTART:20261225T100000Z',
    'DTEND:20261225T105000Z',
    'SUMMARY:Coaching session · GR Wellness',
    'URL:https://meet.example.test/a',
    'LOCATION:https://meet.example.test/a',
    'STATUS:CONFIRMED',
    'END:VEVENT',
  ]);
  assertEquals(
    lines.filter((l) => l.startsWith('UID:')),
    [`UID:${U1}@grantrogerswellness.com`, `UID:${U2}@grantrogerswellness.com`],
  );
  assertEquals(lines.filter((l) => l.startsWith('URL:')).length, 1, 'no link, no URL');
  assertEquals(lines.at(-2), 'END:VCALENDAR');
});

Deno.test('in Spanish for a Spanish-speaking client; an empty feed is still a calendar', () => {
  const es = renderFeed({ ...FEED, locale: 'es' }, NOW);
  assert(es.includes('SUMMARY:Sesión de coaching · GR Wellness'));
  assert(es.includes('X-WR-CALNAME:Sesiones · GR Wellness'));
  assertEquals(
    renderFeed({ locale: 'en', sessions: [] }, NOW)
      .split('\r\n')
      .filter((l) => l.includes('VEVENT')),
    [],
  );
});

Deno.test('a link that isn’t a plain https address, or a broken row, stays out', () => {
  const ics = renderFeed(
    {
      locale: 'en',
      sessions: [
        { ...FEED.sessions[0]!, meeting_url: 'https://x.test/a\r\nATTENDEE:evil' },
        { ...FEED.sessions[0]!, uid: U2, meeting_url: 'javascript:alert(1)' },
        { ...FEED.sessions[0]!, uid: 'not-a-uuid' },
        { ...FEED.sessions[0]!, starts_at: 'never' },
      ],
    },
    NOW,
  );
  assertEquals(ics.match(/BEGIN:VEVENT/g)?.length, 2);
  assert(!ics.includes('ATTENDEE') && !ics.includes('javascript') && !ics.includes('not-a-uuid'));
});

Deno.test('long lines fold at 75 octets and unfold to the same text', () => {
  const long = `https://meet.example.test/${'a'.repeat(120)}`;
  const ics = renderFeed({ locale: 'es', sessions: [{ ...FEED.sessions[0]!, meeting_url: long }] }, NOW);
  for (const line of ics.split('\r\n')) assert(new TextEncoder().encode(line).length <= 75, line);
  assert(ics.replace(/\r\n /g, '').includes(`URL:${long}`), 'unfolds to the same link');
});

Deno.test('the handler: the feed with its headers; HEAD has no body', async () => {
  const asked: string[] = [];
  const readFeed = (t: string) => {
    asked.push(t);
    return Promise.resolve(FEED);
  };
  const res = await handleIcs(get(), { readFeed, now: () => NOW });
  assertEquals(res.status, 200);
  assertEquals(asked, [TOKEN]);
  assertEquals(res.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assertEquals(res.headers.get('cache-control'), CACHE);
  assertEquals(CACHE, 'private, max-age=900');
  assertEquals(res.headers.get('x-content-type-options'), 'nosniff');
  assertEquals(res.headers.get('referrer-policy'), 'no-referrer');
  assertEquals(await res.text(), renderFeed(FEED, NOW));
  const head = await handleIcs(get(URL_, 'HEAD'), { readFeed, now: () => NOW });
  assertEquals([head.status, await head.text()], [200, '']);
});

Deno.test(
  'the handler: 404 for any token without a feed, without asking Postgres for a malformed one',
  async () => {
    const asked: string[] = [];
    const readFeed = (t: string) => {
      asked.push(t);
      return Promise.resolve(null);
    };
    const unknown = await handleIcs(get(), { readFeed });
    const malformed = await handleIcs(get('https://x.test/functions/v1/ics/abc.ics'), { readFeed });
    assertEquals([unknown.status, malformed.status], [404, 404]);
    assertEquals(unknown.headers.get('cache-control'), 'no-store');
    assertEquals(asked, [TOKEN]);
  },
);

Deno.test(
  'the handler: other methods, not configured, and a failing read logged by status only',
  async () => {
    assertEquals((await handleIcs(get(URL_, 'POST'), { readFeed: () => Promise.resolve(FEED) })).status, 405);
    assertEquals((await handleIcs(get(), { readFeed: null })).status, 503);
    const { result, logged } = await quietly(() =>
      handleIcs(get(), { readFeed: () => Promise.reject(new Error('feed 500')) }),
    );
    assertEquals([result.status, result.headers.get('cache-control')], [503, 'no-store']);
    const other = await quietly(() => handleIcs(get(), { readFeed: () => Promise.reject(new Error(TOKEN)) }));
    assertEquals([...logged, ...other.logged], ['ics: feed 500', 'ics: error'], 'never the token');
  },
);

Deno.test('restFeed asks calendar_feed as the service role and checks the answer', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const answer = (status: number, body: unknown) =>
    ((url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as unknown as typeof fetch;
  const feed = await restFeed(
    'https://project.example.test/',
    'service-key',
    answer(200, {
      locale: 'es',
      sessions: [...FEED.sessions, { uid: 1 }],
    }),
  )(TOKEN);
  assertEquals(feed, { locale: 'es', sessions: FEED.sessions });
  assertEquals(calls[0]?.url, 'https://project.example.test/rest/v1/rpc/calendar_feed');
  assertEquals(JSON.parse(String(calls[0]?.init?.body)), { token: TOKEN });
  assertEquals(new Headers(calls[0]?.init?.headers).get('authorization'), 'Bearer service-key');
  assertEquals(await restFeed('https://p.test', 'k', answer(200, null))(TOKEN), null);
  await assertRejects(() => restFeed('https://p.test', 'k', answer(500, {}))(TOKEN), Error, 'feed 500');
  await assertRejects(
    () => restFeed('https://p.test', 'k', answer(200, { locale: 1 }))(TOKEN),
    Error,
    'feed 502',
  );
});

Deno.test('LOCATION is escaped text; URL is the address as it is', () => {
  const ics = renderFeed(
    { locale: 'en', sessions: [{ ...FEED.sessions[0]!, meeting_url: 'https://x.test/a,b;c\\d' }] },
    NOW,
  );
  const lines = ics.split('\r\n');
  assert(lines.includes('URL:https://x.test/a,b;c\\d'), 'URL unescaped');
  assert(lines.includes('LOCATION:https://x.test/a\\,b\\;c\\\\d'), 'LOCATION escaped');
});
