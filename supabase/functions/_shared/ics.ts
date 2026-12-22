// ics (brief §11): a client's sessions as a calendar a calendar app subscribes to, at
// /functions/v1/ics/{token}.ics. A calendar app sends no JWT, so the token is the only key: 32 random
// bytes, of which Postgres keeps only the SHA-256 (calendar_feed). Generic titles; the joining link
// when there is one. Logs a step and a status only; never the token or anything in the feed.

/** A token as the client got it: 32 bytes in base64url, no padding. */
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Calendar apps poll; the brief asks for 15 minutes. */
export const CACHE = 'private, max-age=900';

export interface FeedSession {
  uid: string;
  starts_at: string;
  ends_at: string;
  meeting_url: string | null;
}
export interface Feed {
  locale: string;
  sessions: FeedSession[];
}
/** Postgres's answer for a token: its feed, or null when no feed has it. Throws "<step> <status>". */
export type ReadFeed = (token: string) => Promise<Feed | null>;

const COPY = {
  en: { title: 'Coaching session · GR Wellness', calendar: 'GR Wellness sessions' },
  es: { title: 'Sesión de coaching · GR Wellness', calendar: 'Sesiones · GR Wellness' },
} as const;

/** One form for the app's file and this feed (src/shared/sessions.ts `sessionUid`). */
const uid = (id: string) => `${id}@grantrogerswellness.com`;

const icsTime = (instant: string | Date) =>
  new Date(instant)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/** Text escaped for an iCalendar value (RFC 5545 §3.3.11); control characters dropped. */
const icsText = (text: string) =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
    // deno-lint-ignore no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');

/** A content line folded at 75 octets (RFC 5545 §3.1), never inside a character. */
function fold(line: string): string {
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const validTime = (t: string) => !Number.isNaN(new Date(t).getTime());
/** A joining link fit for URL: https, no spaces or controls. */
const safeUrl = (u: string | null) => (u && /^https:\/\/[!-~]+$/.test(u) ? u : null);

/** The feed as an iCalendar file. */
export function renderFeed(feed: Feed, now: Date): string {
  const copy = feed.locale === 'es' ? COPY.es : COPY.en;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GR Wellness//Sessions//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(copy.calendar)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const s of feed.sessions) {
    if (!validTime(s.starts_at) || !validTime(s.ends_at) || !/^[0-9a-f-]{36}$/.test(s.uid)) continue;
    const url = safeUrl(s.meeting_url);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid(s.uid)}`,
      `DTSTAMP:${icsTime(now)}`,
      `DTSTART:${icsTime(s.starts_at)}`,
      `DTEND:${icsTime(s.ends_at)}`,
      `SUMMARY:${icsText(copy.title)}`,
      ...(url ? [`URL:${url}`, `LOCATION:${icsText(url)}`] : []),
      'STATUS:CONFIRMED',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** The token from /…/ics/{token}.ics, or null. */
export function tokenFrom(url: string): string | null {
  const m = /\/ics\/([^/]+)\.ics$/.exec(new URL(url).pathname);
  return m && TOKEN.test(m[1] ?? '') ? (m[1] as string) : null;
}

const notFound = () =>
  new Response('Not found\n', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });

/** GET or HEAD a feed: 404 for any token no feed has (malformed, unknown, turned off or replaced). */
export async function handleIcs(
  req: Request,
  { readFeed, now = () => new Date() }: { readFeed: ReadFeed | null; now?: () => Date },
): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
  }
  if (!readFeed)
    return new Response('Not configured\n', { status: 503, headers: { 'cache-control': 'no-store' } });
  const token = tokenFrom(req.url);
  if (!token) return notFound();
  let feed: Feed | null;
  try {
    feed = await readFeed(token);
  } catch (e) {
    const own = e instanceof Error && /^feed \d{3}$/.test(e.message);
    console.error(`ics: ${own ? (e as Error).message : 'error'}`);
    return new Response('Try again later\n', { status: 503, headers: { 'cache-control': 'no-store' } });
  }
  if (!feed) return notFound();
  const body = renderFeed(feed, now());
  return new Response(req.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'inline; filename="sessions.ics"',
      'cache-control': CACHE,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
}

/** Postgres's calendar_feed through PostgREST, as the service role. */
export function restFeed(supabaseUrl: string, serviceKey: string, fetchImpl: typeof fetch = fetch): ReadFeed {
  const base = supabaseUrl.replace(/\/+$/, '');
  return async (token) => {
    const res = await fetchImpl(`${base}/rest/v1/rpc/calendar_feed`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => undefined);
    if (!res.ok) throw new Error(`feed ${res.status}`);
    if (body === null) return null;
    const b = body as { locale?: unknown; sessions?: unknown };
    if (typeof b?.locale !== 'string' || !Array.isArray(b.sessions)) throw new Error('feed 502');
    return {
      locale: b.locale,
      sessions: b.sessions.filter(
        (s): s is FeedSession =>
          typeof s?.uid === 'string' &&
          typeof s.starts_at === 'string' &&
          typeof s.ends_at === 'string' &&
          (s.meeting_url === null || typeof s.meeting_url === 'string'),
      ),
    };
  };
}
