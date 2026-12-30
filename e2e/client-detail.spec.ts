import { expect, test, type Page, type Route, type WebSocketRoute } from '@playwright/test';
import {
  COACH_ID,
  coachSession,
  json,
  noSeriousAxeViolations,
  openSignedIn,
  routeCoach,
  type Factor,
} from './coach';
import { BACKEND } from './session';

// The coach's client detail (brief §10) over routed rows: the heatmap, the feeling line with
// programme changes, completion per practice, and the feed, where a voice note can be marked heard.
// What each row may hold is RLS's business (pgTAP); here the page's reading of it. Rows are written
// around a fixed Wednesday, the client's `today`, so nothing depends on when the test runs.

test.use({ serviceWorkers: 'block' });

const FACTORS: Factor[] = [{ id: 'f1', factor_type: 'totp', status: 'verified' }];
const TODAY = '2026-12-16';
const DAY_MS = 86_400_000;
const ANA = '00000000-0000-4000-8000-0000000000a1';
const MEI = '00000000-0000-4000-8000-0000000000a2';
const SAM = '00000000-0000-4000-8000-0000000000a3';
const LEO = '00000000-0000-4000-8000-0000000000a4';

const date = (offset: number) =>
  new Date(Date.parse(`${TODAY}T12:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
const offsetOf = (day: string) =>
  Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${TODAY}T12:00:00Z`)) / DAY_MS);

const summaryRow = (over: Record<string, unknown>) => ({
  coach_id: COACH_ID,
  timezone: 'Europe/London',
  status: 'active',
  invited_at: `${date(-90)}T09:00:00Z`,
  started_on: date(-89),
  today: TODAY,
  programme_id: 'prog-2',
  programme_starts_on: date(-30),
  programme_ends_on: date(59),
  health_consent: true,
  sees_logs: true,
  last_active_at: `${TODAY}T08:00:00Z`,
  days: [],
  unheard_voice_notes: 1,
  health_updated: false,
  ...over,
});

const SUMMARY: Record<string, unknown>[] = [
  summaryRow({ client_id: ANA, full_name: 'Ana Ruiz' }),
  summaryRow({
    client_id: MEI,
    full_name: 'Mei Chen',
    health_consent: false,
    sees_logs: false,
    unheard_voice_notes: 0,
  }),
  summaryRow({
    client_id: SAM,
    full_name: 'Sam Patel',
    status: 'invited',
    started_on: null,
    programme_id: null,
    programme_starts_on: null,
    programme_ends_on: null,
    health_consent: false,
    sees_logs: false,
    last_active_at: null,
    unheard_voice_notes: 0,
  }),
  // Coaching ended at local midnight starting Sunday 18 October (BST): the last day is the 17th.
  summaryRow({
    client_id: LEO,
    full_name: 'Leo Park',
    status: 'ended',
    ended_at: '2026-10-17T23:00:00Z',
    unheard_voice_notes: 0,
  }),
];

const PROGRAMMES = [
  { id: 'prog-1', title: 'Foundations', starts_on: date(-120), ends_on: date(-31), programme_items: [] },
  {
    id: 'prog-2',
    title: 'Steady',
    starts_on: date(-30),
    ends_on: date(59),
    programme_items: [
      { valid_from: date(-30), valid_to: null },
      { valid_from: date(-10), valid_to: null },
    ],
  },
];

/** Sun salute every day (done but on every fourth day); box breathing on weekdays from 10 days ago. */
function weekItems(from: string, to: string) {
  const rows: Record<string, unknown>[] = [];
  for (let o = offsetOf(from); o <= offsetOf(to); o++) {
    const day = date(o);
    const rest = o === -2;
    rows.push({
      day,
      item_id: 'i1',
      practice_id: 'p1',
      type: 'yoga',
      title_en: 'Sun salute',
      title_es: 'Saludo al sol',
      time_of_day: 'morning',
      sort_order: 1,
      status: o > 0 || rest || o % 4 === 0 ? null : 'done',
      rest_day: rest,
    });
    const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (o >= -10 && dow >= 1 && dow <= 5)
      rows.push({
        day,
        item_id: 'i2',
        practice_id: 'p2',
        type: 'breathwork',
        title_en: 'Box breathing',
        title_es: 'Respiración cuadrada',
        time_of_day: 'evening',
        sort_order: 2,
        status: o === -1 ? 'partial' : null,
        rest_day: rest,
      });
  }
  return rows;
}

const FEEDBACK = [
  {
    id: 41,
    mood: 4,
    note: 'Calmer than last week.',
    created_at: `${TODAY}T08:05:00Z`,
    completions: {
      scheduled_for: TODAY,
      programme_items: { practices: { type: 'yoga', title_en: 'Sun salute', title_es: 'Saludo al sol' } },
    },
  },
  ...[-1, -3, -5].map((o, i) => ({
    id: 30 + i,
    mood: 3,
    note: null,
    created_at: `${date(o)}T08:05:00Z`,
    completions: {
      scheduled_for: date(o),
      programme_items: { practices: { type: 'yoga', title_en: 'Sun salute', title_es: 'Saludo al sol' } },
    },
  })),
];

type Voice = {
  id: number;
  feedback_id: number | null;
  duration_sec: number;
  mime_type: string;
  heard_by_coach_at: string | null;
  created_at: string;
};
const VOICE: Voice[] = [
  {
    id: 71,
    feedback_id: 41,
    duration_sec: 34,
    mime_type: 'audio/webm;codecs=opus',
    heard_by_coach_at: null,
    created_at: `${TODAY}T08:06:00Z`,
  },
  {
    id: 70,
    feedback_id: null,
    duration_sec: 75,
    mime_type: 'audio/mp4',
    heard_by_coach_at: `${date(-3)}T19:00:00Z`,
    created_at: `${date(-3)}T18:00:00Z`,
  },
];

const REFLECTIONS = [
  {
    id: 5,
    week_start: date(-9),
    mood: 4,
    text: 'A good week, slept better.',
    updated_at: `${date(-5)}T20:00:00Z`,
  },
];
const RESTS = [{ local_date: date(-2), created_at: `${date(-2)}T07:00:00Z` }];

/** Answers the realtime socket: joins succeed; `pulse` sends what the database sends on a change. */
function fakeRealtime() {
  let socket: WebSocketRoute | undefined;
  let topic = '';
  return {
    handler: (ws: WebSocketRoute) => {
      socket = ws;
      ws.onMessage((raw) => {
        const [joinRef, ref, t, event] = JSON.parse(String(raw)) as [string | null, string, string, string];
        if (event === 'phx_join') {
          topic = t;
          ws.send(JSON.stringify([joinRef, ref, t, 'phx_reply', { status: 'ok', response: {} }]));
        } else if (event === 'heartbeat')
          ws.send(JSON.stringify([null, ref, 'phoenix', 'phx_reply', { status: 'ok', response: {} }]));
      });
    },
    joined: () => topic !== '',
    pulse: () => {
      socket?.send(
        JSON.stringify([null, null, topic, 'broadcast', { type: 'broadcast', event: 'roster', payload: {} }]),
      );
    },
  };
}

interface Options {
  /** Voice notes the back end holds; marking one heard stamps it. */
  voice?: Voice[];
  /** The answer to marking a voice note heard. */
  heardStatus?: number;
  /** Summary reads fail, the query's own retry included, until the test brings them back. */
  summaryDown?: boolean;
  /** The answer to saving a client's streak settings. */
  gameStatus?: number;
  /** Reads of the client's day-by-day history fail until the test brings them back. */
  historyDown?: boolean;
  /** The answer voice-note-url gives (200 signs a URL to a short WAV). */
  voiceUrlStatus?: number;
  /** The answers to saving private notes, one per save (then 201): `lost` commits, then the answer is lost. */
  noteSaves?: (201 | 403 | 'lost')[];
  /** The answers to reading private notes, one per read (then 200). */
  noteLoads?: number[];
  /** Deleting a note matches nothing (RLS hid it). */
  noteDeleteRefused?: boolean;
  /** The answers to adding sessions, one per add (then 201): `lost` commits, then the answer is lost. */
  sessionAdds?: (201 | 403 | 'lost')[];
  /** Changing a session: `refused` matches nothing (RLS hid it); `rule` is the guard's 23514. */
  sessionChange?: 'refused' | 'rule';
  /** Session notes: changing, adding and deleting one are refused (RLS: coaching closed meanwhile). */
  sessionNotesRefused?: boolean;
  /** The answer to saving the client's rest days (0: no answer at all). */
  restStatus?: number;
  /** How many reads of the client's rest days fail before one answers. */
  restLoadsDown?: number;
  /** The answers to sending messages, one per send (then 201): `lost` commits, then the answer is lost. */
  messageSaves?: (201 | 403 | 'lost')[];
  /** Weekly check-in questions (DECISIONS 2026-12-30): the questions, answers and client's language. */
  checkin?: { questions?: CheckinRow[]; answers?: Record<string, unknown>[]; locale?: 'en' | 'es' };
}

/** A message row as the coach reads it (DECISIONS 2026-12-30). */
interface MessageRow {
  id: string;
  client_id: string;
  sender: 'coach' | 'client';
  body: string;
  created_at: string;
  read_at: string | null;
  client_generated_id: string;
  reply_to_voice_note: number | null;
  reply_to_reflection: number | null;
}

/** Ana's thread: the coach's welcome (read), then her answer, not yet read. */
const messageThread = (): MessageRow[] => [
  {
    id: 'm0000000-0000-4000-8000-000000000001',
    client_id: ANA,
    sender: 'coach',
    body: 'Welcome, Ana. Write here any time.',
    created_at: `${date(-3)}T09:00:00Z`,
    read_at: `${date(-3)}T10:00:00Z`,
    client_generated_id: 'w0000000-0000-4000-8000-000000000001',
    reply_to_voice_note: null,
    reply_to_reflection: null,
  },
  {
    id: 'm0000000-0000-4000-8000-000000000002',
    client_id: ANA,
    sender: 'client',
    body: 'Thank you! The evening practice is helping.',
    created_at: `${date(-1)}T19:30:00Z`,
    read_at: null,
    client_generated_id: 'w0000000-0000-4000-8000-000000000002',
    reply_to_voice_note: null,
    reply_to_reflection: null,
  },
];

type CheckinRow = {
  id: number;
  client_id: string;
  kind: 'scale' | 'text';
  prompt: string;
  low_label: string | null;
  high_label: string | null;
};

/**
 * Sessions around the fixed now (Wednesday 16 December, 12:00 UTC), for Ana unless named: one to
 * come by hand with a link, a Calendly booking, one past and never marked, one completed with a
 * note, one cancelled, a superseded booking (never listed) and three older ones; Leo's (ended) last.
 */
const SESSION_NOW = Date.parse('2026-12-16T12:00:00Z');
const sessionAt = (hours: number) => new Date(SESSION_NOW + hours * 3_600_000).toISOString();
const sessionRows = () =>
  [
    {
      id: 's-up',
      client_id: ANA,
      at: 46,
      status: 'scheduled',
      source: 'manual',
      url: 'https://meet.example.test/ana',
    },
    {
      id: 's-cal',
      client_id: ANA,
      at: 141,
      status: 'scheduled',
      source: 'calendly',
      url: 'https://meet.example.test/cal',
    },
    { id: 's-mark', client_id: ANA, at: -26, status: 'scheduled', source: 'manual', url: null },
    {
      id: 's-done',
      client_id: ANA,
      at: -170,
      status: 'completed',
      source: 'manual',
      url: null,
      note: 'Knee better.',
    },
    { id: 's-off', client_id: ANA, at: -338, status: 'cancelled', source: 'manual', url: null },
    { id: 's-sup', client_id: ANA, at: -340, status: 'superseded', source: 'calendly', url: null },
    { id: 's-old1', client_id: ANA, at: -506, status: 'completed', source: 'manual', url: null },
    { id: 's-old2', client_id: ANA, at: -674, status: 'completed', source: 'manual', url: null },
    { id: 's-old3', client_id: ANA, at: -842, status: 'completed', source: 'manual', url: null },
    {
      id: 's-leo',
      client_id: LEO,
      at: -1600,
      status: 'completed',
      source: 'manual',
      url: null,
      note: 'Last one.',
    },
  ].map((r) => ({
    id: r.id,
    client_id: r.client_id,
    starts_at: sessionAt(r.at),
    ends_at: sessionAt(r.at + 50 / 60),
    status: r.status,
    source: r.source,
    meeting_url: r.url,
    note: r.note ?? null,
  }));

/** Thirty seconds of silence as a WAV (8 kHz, 16-bit mono): something every browser can play. */
function silence(): Buffer {
  const rate = 8000;
  const data = rate * 2 * 30;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(data, 40);
  return b;
}

async function openDetail(page: Page, path = '/coach', options: Options = {}) {
  const attempted = await routeCoach(page, { factors: FACTORS });
  await page.route(`${BACKEND}/rest/v1/rpc/activate_my_membership`, (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, json(200, []));
  // Leo's link ended: the game settings it kept (the client's own are no longer the coach's to read).
  await page.route(`${BACKEND}/rest/v1/coach_clients*`, async (route) => {
    const url = new URL(route.request().url());
    if (
      url.searchParams.get('client_id') === `eq.${LEO}` &&
      url.searchParams.get('select')?.includes('ended_')
    )
      await json(200, { ended_streak_mode: 'weekly', ended_weekly_target: 5, ended_pause_days: 2 })(route);
    else await route.fallback();
  });
  const voice = { notes: (options.voice ?? VOICE).map((v) => ({ ...v })) };
  // Every request the page makes to a table or RPC, with its query string (filters included).
  const asked: string[] = [];
  const weeks: { from_date: string; to_date: string }[] = [];
  const record = (handler: (route: Route) => Promise<void>) => async (route: Route) => {
    const url = new URL(route.request().url());
    asked.push(`${route.request().method()} ${url.pathname}${decodeURIComponent(url.search)}`);
    await handler(route);
  };
  const summary = { down: options.summaryDown ?? false };
  await page.route(
    `${BACKEND}/rest/v1/coach_client_summary*`,
    record(async (route) => {
      if (summary.down) {
        await json(500, { message: 'down' })(route);
        return;
      }
      const id = new URL(route.request().url()).searchParams.get('client_id')?.replace('eq.', '');
      await json(200, id ? SUMMARY.filter((r) => r.client_id === id) : SUMMARY)(route);
    }),
  );
  await page.route(`${BACKEND}/rest/v1/programmes*`, record(json(200, PROGRAMMES)));
  await page.route(
    `${BACKEND}/rest/v1/rpc/week_items`,
    record(async (route) => {
      const body = route.request().postDataJSON() as { from_date: string; to_date: string };
      weeks.push(body);
      await json(200, weekItems(body.from_date, body.to_date))(route);
    }),
  );
  await page.route(`${BACKEND}/rest/v1/rest_days*`, record(json(200, RESTS)));
  await page.route(`${BACKEND}/rest/v1/feedback*`, record(json(200, FEEDBACK)));
  await page.route(
    `${BACKEND}/rest/v1/voice_notes*`,
    record(async (route) => json(200, voice.notes)(route)),
  );
  await page.route(`${BACKEND}/rest/v1/reflections*`, record(json(200, REFLECTIONS)));
  // Points: the client's streak settings, and a day of history per day asked, every practice done.
  const game = {
    settings: { streak_mode: 'weekly', weekly_target: 5, pause_days: 2 },
    saved: [] as unknown[],
    historyDown: options.historyDown ?? false,
    status: options.gameStatus ?? 204,
  };
  // The client's weekly rest days, in the same row as their streak settings.
  const rest = {
    days: 2,
    saved: [] as unknown[],
    status: options.restStatus ?? 204,
    loadsDown: options.restLoadsDown ?? 0,
  };
  await page.route(
    `${BACKEND}/rest/v1/client_settings*`,
    record(async (route) => {
      if (new URL(route.request().url()).searchParams.get('select') === 'rest_days_per_week') {
        if (rest.loadsDown > 0) {
          rest.loadsDown -= 1;
          await json(500, { message: 'down' })(route);
          return;
        }
        await json(200, { rest_days_per_week: rest.days })(route);
        return;
      }
      await json(200, game.settings)(route);
    }),
  );
  await page.route(
    `${BACKEND}/rest/v1/rpc/set_rest_allowance`,
    record(async (route) => {
      const body = route.request().postDataJSON() as { client: string; days: number };
      rest.saved.push(body);
      const status = rest.status;
      if (status === 0) {
        await route.abort('failed');
        return;
      }
      if (status < 300) rest.days = body.days;
      await route.fulfill({
        status,
        contentType: 'application/json',
        body:
          status < 300
            ? ''
            : JSON.stringify(
                status === 403
                  ? { code: '42501', message: 'not allowed' }
                  : { code: 'XX000', message: 'down' },
              ),
      });
    }),
  );
  await page.route(
    `${BACKEND}/rest/v1/rpc/progress_days`,
    record(async (route) => {
      if (game.historyDown) {
        await json(500, { message: 'down' })(route);
        return;
      }
      const body = route.request().postDataJSON() as { from_date: string; to_date: string };
      const rows = [];
      for (let d = body.from_date; d <= body.to_date; d = date(offsetOf(d) + 1))
        rows.push({ day: d, due: 1, done: 1, partial: 0, feelings: 0, notes: 0, rest: false });
      await json(200, rows)(route);
    }),
  );
  await page.route(
    `${BACKEND}/rest/v1/rpc/set_game_settings`,
    record(async (route) => {
      const body = route.request().postDataJSON() as { mode: string; target: number; pauses: number };
      game.saved.push(body);
      const status = game.status;
      if (status < 300)
        game.settings = { streak_mode: body.mode, weekly_target: body.target, pause_days: body.pauses };
      await route.fulfill({
        status,
        contentType: 'application/json',
        body:
          status < 300
            ? ''
            : JSON.stringify(
                status === 403
                  ? { code: '42501', message: 'not allowed' }
                  : { code: 'XX000', message: 'down' },
              ),
      });
    }),
  );
  const heard: unknown[] = [];
  await page.route(
    `${BACKEND}/rest/v1/rpc/mark_voice_note_heard`,
    record(async (route) => {
      const body = route.request().postDataJSON() as { note_id: number };
      heard.push(body);
      const status = options.heardStatus ?? 204;
      if (status < 300)
        voice.notes = voice.notes.map((v) =>
          v.id === body.note_id ? { ...v, heard_by_coach_at: new Date().toISOString() } : v,
        );
      await route.fulfill({ status, contentType: 'application/json', body: status < 300 ? '' : '{}' });
    }),
  );
  // Voice-note playback: the function signs a path; the file is served from it.
  const played = { asked: [] as unknown[], files: 0, status: options.voiceUrlStatus ?? 200 };
  await page.route(`${BACKEND}/functions/v1/voice-note-url`, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      });
      return;
    }
    played.asked.push(route.request().postDataJSON());
    const status = played.status;
    const body =
      status === 200
        ? { path: '/storage/v1/object/sign/voice-notes/a1/71.m4a?token=t', expires_in: 600 }
        : { error: status === 404 ? 'not_uploaded' : status === 403 ? 'not_allowed' : 'try_again' };
    await route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(body),
    });
  });
  await page.route(`${BACKEND}/storage/v1/object/sign/voice-notes/**`, async (route) => {
    played.files++;
    await route.fulfill({ status: 200, contentType: 'audio/wav', body: silence() });
  });
  // Private notes, kept oldest first: the app asks for the order it shows.
  const notes = {
    rows: [
      {
        id: 89,
        client_id: LEO,
        client_generated_id: 'n-89',
        body: 'Finished strong.',
        created_at: `${date(-61)}T17:30:00Z`,
        updated_at: `${date(-61)}T17:30:00Z`,
      },
      {
        id: 90,
        client_id: ANA,
        client_generated_id: 'n-90',
        body: 'Prefers mornings.\nAsk about the knee.',
        created_at: `${date(-7)}T09:00:00Z`,
        updated_at: `${date(-7)}T09:00:00Z`,
      },
    ],
    added: [] as Record<string, unknown>[],
    deleted: [] as string[],
    saves: [...(options.noteSaves ?? [])],
    loads: [...(options.noteLoads ?? [])],
  };
  await page.route(
    `${BACKEND}/rest/v1/coach_notes*`,
    record(async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as { client_id: string; client_generated_id: string; body: string };
        notes.added.push(body);
        // The database's unique write id: a save sent again lands once.
        if (notes.rows.some((n) => n.client_generated_id === body.client_generated_id)) {
          await json(409, { code: '23505', message: 'duplicate key value' })(route);
          return;
        }
        const answer = notes.saves.shift() ?? 201;
        if (answer === 403) {
          await json(403, { code: '42501', message: 'not allowed' })(route);
          return;
        }
        notes.rows.push({
          id: 90 + notes.added.length,
          ...body,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        if (answer === 'lost') await route.abort('failed');
        else await route.fulfill({ status: 201, body: '' });
        return;
      }
      if (req.method() === 'DELETE') {
        const id = url.searchParams.get('id')?.replace('eq.', '') ?? '';
        notes.deleted.push(id);
        const before = notes.rows.length;
        if (!options.noteDeleteRefused) notes.rows = notes.rows.filter((n) => String(n.id) !== id);
        await route.fulfill({
          status: 204,
          // As Supabase's gateway does, so the browser lets supabase-js read the count.
          headers: {
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'content-range',
            'content-range': `*/${String(before - notes.rows.length)}`,
          },
        });
        return;
      }
      const load = notes.loads.shift() ?? 200;
      if (load !== 200) {
        await json(load, { message: 'unavailable' })(route);
        return;
      }
      const client = url.searchParams.get('client_id')?.replace('eq.', '');
      const rows = notes.rows.filter((n) => n.client_id === client);
      if (url.searchParams.get('order') === 'created_at.desc,id.desc') rows.reverse();
      await json(
        200,
        rows.map((r) => ({
          id: r.id,
          client_id: r.client_id,
          body: r.body,
          created_at: r.created_at,
          updated_at: r.updated_at,
        })),
      )(route);
    }),
  );
  // Health screenings: Ana answered on joining and updated it three days ago; Leo answered once.
  const health = {
    rows: [
      {
        id: 11,
        client_id: ANA,
        based_on_id: null,
        has_injury: true,
        has_condition: false,
        is_pregnant: false,
        details: 'Left knee, from running.',
        created_at: `${date(-88)}T10:00:00Z`,
      },
      {
        id: 12,
        client_id: ANA,
        based_on_id: 11,
        has_injury: false,
        has_condition: false,
        is_pregnant: false,
        details: '  ',
        created_at: `${date(-3)}T19:00:00Z`,
      },
      {
        id: 21,
        client_id: LEO,
        based_on_id: null,
        has_injury: false,
        has_condition: true,
        is_pregnant: false,
        details: null,
        // Just before midnight UTC in summer: already the next day in London, which the page shows.
        created_at: `${date(-150)}T23:30:00Z`,
      },
    ] as {
      id: number;
      client_id: string;
      based_on_id: number | null;
      has_injury: boolean;
      has_condition: boolean;
      is_pregnant: boolean;
      details: string | null;
      created_at: string;
    }[],
    seen: [] as unknown[],
    seenStatus: 204,
  };
  await page.route(
    `${BACKEND}/rest/v1/screenings*`,
    record(async (route) => {
      const id = new URL(route.request().url()).searchParams.get('client_id')?.replace('eq.', '');
      await json(
        200,
        health.rows.filter((r) => r.client_id === id).sort((a, b) => b.id - a.id),
      )(route);
    }),
  );
  await page.route(
    `${BACKEND}/rest/v1/rpc/mark_health_seen`,
    record(async (route) => {
      health.seen.push(route.request().postDataJSON());
      await route.fulfill({
        status: health.seenStatus,
        contentType: 'application/json',
        body: health.seenStatus < 300 ? '' : '{"code":"42501","message":"not allowed"}',
      });
    }),
  );
  // Sessions and the coach's notes on them, as PostgREST answers them (notes embedded as a list).
  const sessions = {
    rows: sessionRows(),
    added: [] as Record<string, unknown>[],
    changed: [] as { id: string; values: Record<string, unknown> }[],
    noteWrites: [] as { method: string; session: string; body?: unknown }[],
    adds: [...(options.sessionAdds ?? [])],
  };
  await page.route(
    `${BACKEND}/rest/v1/sessions*`,
    record(async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, string | null>;
        sessions.added.push(body);
        if (sessions.rows.some((r) => r.id === body.client_generated_id)) {
          await json(409, { code: '23505', message: 'duplicate key value' })(route);
          return;
        }
        const answer = sessions.adds.shift() ?? 201;
        if (answer === 403) {
          await json(403, { code: '42501', message: 'new row violates row-level security policy' })(route);
          return;
        }
        sessions.rows.push({
          id: String(body.client_generated_id),
          client_id: String(body.client_id),
          starts_at: String(body.starts_at),
          ends_at: String(body.ends_at),
          status: 'scheduled',
          source: 'manual',
          meeting_url: body.meeting_url ?? null,
          note: null,
        });
        if (answer === 'lost') await route.abort('failed');
        else await route.fulfill({ status: 201, body: '' });
        return;
      }
      if (req.method() === 'PATCH') {
        // By id, or (a lost add saved again) by its write id, which is the fake's row id.
        const id =
          (url.searchParams.get('id') ?? url.searchParams.get('client_generated_id'))?.replace('eq.', '') ??
          '';
        const values = req.postDataJSON() as Record<string, unknown>;
        sessions.changed.push({ id, values });
        if (options.sessionChange === 'rule') {
          await json(400, { code: '23514', message: 'check violation' })(route);
          return;
        }
        const row = sessions.rows.find((r) => r.id === id);
        if (!row || options.sessionChange === 'refused') {
          await json(200, [])(route);
          return;
        }
        Object.assign(row, values);
        await json(200, [{ id }])(route);
        return;
      }
      const client = url.searchParams.get('client_id')?.replace('eq.', '');
      await json(
        200,
        sessions.rows
          .filter((r) => r.client_id === client)
          .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
          .map((r) => ({
            id: r.id,
            starts_at: r.starts_at,
            ends_at: r.ends_at,
            status: r.status,
            source: r.source,
            meeting_url: r.meeting_url,
            session_notes: r.note === null ? [] : [{ body: r.note }],
          })),
      )(route);
    }),
  );
  await page.route(
    `${BACKEND}/rest/v1/session_notes*`,
    record(async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const fromQuery = url.searchParams.get('session_id')?.replace('eq.', '') ?? '';
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as { session_id: string; body: string };
        sessions.noteWrites.push({ method: 'POST', session: body.session_id, body: req.postDataJSON() });
        if (options.sessionNotesRefused) {
          await json(403, { code: '42501', message: 'new row violates row-level security policy' })(route);
          return;
        }
        const row = sessions.rows.find((r) => r.id === body.session_id);
        if (row) row.note = body.body;
        await route.fulfill({ status: 201, body: '' });
        return;
      }
      const row = sessions.rows.find((r) => r.id === fromQuery);
      if (req.method() === 'PATCH') {
        const body = req.postDataJSON() as { body: string };
        sessions.noteWrites.push({ method: 'PATCH', session: fromQuery, body });
        if (!row || row.note === null || options.sessionNotesRefused) {
          await json(200, [])(route);
          return;
        }
        row.note = body.body;
        await json(200, [{ session_id: fromQuery }])(route);
        return;
      }
      if (req.method() === 'DELETE') {
        sessions.noteWrites.push({ method: 'DELETE', session: fromQuery });
        const gone = Boolean(row && row.note !== null && !options.sessionNotesRefused);
        if (gone && row) row.note = null;
        await json(200, gone ? [{ session_id: fromQuery }] : [])(route);
        return;
      }
      await json(200, [])(route);
    }),
  );
  // Weekly check-in questions: the coach's for the client asked, written through RLS (here: up to 3).
  const checkin = {
    questions: (options.checkin?.questions ?? []).map((q) => ({ ...q })),
    answers: options.checkin?.answers ?? [],
    writes: [] as { method: string; query: string; body: unknown }[],
  };
  await page.route(
    `${BACKEND}/rest/v1/checkin_questions*`,
    record(async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const client = url.searchParams.get('client_id')?.replace('eq.', '');
      const id = Number(url.searchParams.get('id')?.replace('eq.', ''));
      if (req.method() === 'GET') {
        await json(
          200,
          checkin.questions.filter((q) => q.client_id === client),
        )(route);
        return;
      }
      const body: unknown = req.method() === 'DELETE' ? null : req.postDataJSON();
      checkin.writes.push({ method: req.method(), query: decodeURIComponent(url.search), body });
      if (req.method() === 'POST') {
        const row = body as Omit<CheckinRow, 'id'>;
        if (checkin.questions.filter((q) => q.client_id === row.client_id).length >= 3) {
          await json(400, { code: '23514', message: 'three questions at most' })(route);
          return;
        }
        checkin.questions.push({ ...row, id: 500 + checkin.writes.length });
        await route.fulfill({ status: 201 });
        return;
      }
      const found = checkin.questions.some((q) => q.id === id);
      if (req.method() === 'PATCH')
        checkin.questions = checkin.questions.map((q) => (q.id === id ? { ...q, ...(body as object) } : q));
      else checkin.questions = checkin.questions.filter((q) => q.id !== id);
      await route.fulfill({ status: 204, headers: { 'content-range': `*/${found ? '1' : '0'}` } });
    }),
  );
  await page.route(
    `${BACKEND}/rest/v1/checkin_answers*`,
    record(async (route) => {
      const client = new URL(route.request().url()).searchParams.get('client_id')?.replace('eq.', '');
      await json(
        200,
        checkin.answers.filter((a) => a.client_id === client),
      )(route);
    }),
  );
  await page.route(`${BACKEND}/rest/v1/profiles*`, async (route) => {
    if (new URL(route.request().url()).searchParams.get('select') === 'locale')
      await json(200, { locale: options.checkin?.locale ?? 'en' })(route);
    else await route.fallback();
  });
  // Messages (DECISIONS 2026-12-30): the coach's threads, sending (one write id per draft) and
  // marking the client's read.
  const messages = {
    rows: messageThread(),
    posts: [] as Record<string, unknown>[],
    reads: [] as { other: string; up_to: string }[],
    saves: [...(options.messageSaves ?? [])],
  };
  await page.route(
    `${BACKEND}/rest/v1/messages*`,
    record(async (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown> & { client_generated_id: string };
        messages.posts.push(body);
        const answer = messages.saves.shift() ?? 201;
        if (answer === 403) {
          await json(403, { code: '42501', message: 'new row violates row-level security policy' })(route);
          return;
        }
        if (messages.rows.some((r) => r.client_generated_id === body.client_generated_id)) {
          await json(409, { code: '23505', message: 'duplicate key value' })(route);
          return;
        }
        messages.rows.push({
          id: `m-${String(messages.rows.length + 1)}`,
          client_id: String(body.client_id),
          sender: 'coach',
          body: String(body.body),
          created_at: new Date().toISOString(),
          read_at: null,
          client_generated_id: body.client_generated_id,
          reply_to_voice_note: (body.reply_to_voice_note as number | undefined) ?? null,
          reply_to_reflection: (body.reply_to_reflection as number | undefined) ?? null,
        });
        if (answer === 'lost') await route.abort('failed');
        else await route.fulfill({ status: 201, body: '' });
        return;
      }
      const id = new URL(req.url()).searchParams.get('client_id')?.replace('eq.', '');
      const rows = messages.rows
        .filter((r) => r.client_id === id)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      await json(200, rows)(route);
    }),
  );
  await page.route(
    `${BACKEND}/rest/v1/rpc/mark_messages_read`,
    record(async (route) => {
      const body = route.request().postDataJSON() as { other: string; up_to: string };
      messages.reads.push(body);
      let marked = 0;
      for (const r of messages.rows)
        if (
          r.client_id === body.other &&
          r.sender === 'client' &&
          r.read_at === null &&
          r.created_at <= body.up_to
        ) {
          r.read_at = new Date().toISOString();
          marked += 1;
        }
      await json(200, marked)(route);
    }),
  );
  const realtime = fakeRealtime();
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, realtime.handler);
  await openSignedIn(page, coachSession('aal2', FACTORS), path);
  return {
    messages,
    attempted,
    asked,
    weeks,
    heard,
    voice,
    summary,
    realtime,
    game,
    rest,
    played,
    notes,
    health,
    sessions,
    checkin,
  };
}

test.describe('client detail', () => {
  test('from the roster: practice, feeling, each practice and the feed; a voice note marked heard @core', async ({
    page,
  }) => {
    const { attempted, asked, heard } = await openDetail(page);
    await page.getByRole('link', { name: 'Ana Ruiz' }).click();
    await expect(page).toHaveURL(new RegExp(`/coach/clients/${ANA}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz' })).toBeFocused();
    await expect(page.getByText('Voice or video note waiting', { exact: true })).toBeVisible();

    // Heatmap: twelve weeks, every day said in words for a screen reader.
    const heat = page.getByRole('table', {
      name: 'Practice on each day of the last 12 weeks, a column per week',
    });
    await expect(heat.getByRole('columnheader')).toHaveCount(12);
    await expect(heat.getByRole('cell', { name: /Wed,? 16 Dec: 0 of 2 done/ })).toBeVisible();
    await expect(heat.getByRole('cell', { name: /Mon,? 14 Dec: Rest day/ })).toBeVisible();
    await expect(heat.getByRole('cell', { name: /Tue,? 15 Dec: 1 of 2 done, 1 partly/ })).toBeVisible();
    await expect(heat.getByRole('cell', { name: /Thu,? 17 Dec: Still to come/ })).toBeVisible();
    await expect(page.getByText(/^Practised on \d+ of \d+ days with something due$/)).toBeVisible();

    // Feeling line, with the programme changes in words beside it.
    await expect(
      page.getByRole('img', { name: 'Average 3.3 out of 5 over 12 weeks; 3.3 in the last 7 days' }),
    ).toBeVisible();
    const marks = page.getByRole('list', { name: 'Programme changes' }).getByRole('listitem');
    await expect(marks).toHaveText(['16 Nov · Steady started', '6 Dec · Steady changed']);

    // Each practice over the last 28 days, rest days left out.
    const rates = page.getByRole('region', { name: 'Each practice, last 28 days' }).getByRole('listitem');
    await expect(rates).toHaveCount(2);
    await expect(rates.first()).toContainText('Sun salute');
    await expect(rates.nth(1)).toContainText('Box breathing');
    // Today is still open, so today's box breathing, not done yet, isn't counted as missed.
    await expect(rates.nth(1)).toContainText('1 of 6');

    // The feed: newest first, the voice note with its feeling, the note in full.
    const feed = page.getByRole('region', { name: 'What they shared' });
    await expect(feed.getByRole('heading', { level: 3 }).first()).toHaveText(/^Wednesday,? 16 December$/);
    await expect(feed.getByText('Sun salute · felt light').first()).toBeVisible();
    await expect(feed.getByText('Calmer than last week.')).toBeVisible();
    await expect(feed.getByText('Times in their time zone (Europe/London)')).toBeVisible();
    await expect(feed.getByText('Weekly reflection, week of 7 Dec · Light')).toBeVisible();
    await expect(feed.getByText('A good week, slept better.')).toBeVisible();
    await expect(feed.getByText('Took a rest day')).toBeVisible();
    await expect(feed.getByText('Heard', { exact: true })).toHaveCount(1);

    await noSeriousAxeViolations(page);
    await feed.getByRole('button', { name: 'Mark heard' }).click();
    await expect(feed.getByRole('button', { name: 'Mark heard' })).toHaveCount(0);
    // Focus moves to what the button became, not back to the page.
    await expect(feed.getByText('Heard', { exact: true }).first()).toBeFocused();
    await expect.poll(() => heard).toEqual([{ note_id: 71 }]);
    // The refetch after the write agrees: still heard once it lands.
    await expect.poll(() => asked.filter((a) => a.includes('/voice_notes')).length).toBeGreaterThan(1);
    await expect(feed.getByText('Heard', { exact: true })).toHaveCount(2);
    await expect(feed.getByRole('button', { name: 'Mark heard' })).toHaveCount(0);

    // Each read names this client and the window; feelings only on ticks inside it; no drafts.
    const reads = (table: string) => asked.filter((a) => a.startsWith(`GET /rest/v1/${table}?`));
    expect(reads('coach_client_summary').at(-1)).toContain(`coach_id=eq.${COACH_ID}`);
    expect(reads('coach_client_summary').at(-1)).toContain(`client_id=eq.${ANA}`);
    expect(reads('programmes').at(-1)).toContain('status=neq.draft');
    for (const table of ['programmes', 'rest_days', 'feedback', 'voice_notes', 'reflections'])
      for (const read of reads(table)) expect(read).toContain(`client_id=eq.${ANA}`);
    expect(reads('feedback').at(-1)).toContain('completions!inner(');
    expect(reads('feedback').at(-1)).toContain(`completions.scheduled_for=gte.${date(-79)}`);
    // The detail's own reflections read (the points read every week's start, from the first day).
    expect(
      reads('reflections')
        .filter((r) => r.includes('select=id,'))
        .at(-1),
    ).toContain(`week_start=gte.${date(-79)}`);
    expect(reads('rest_days').at(-1)).toContain(`local_date=gte.${date(-79)}`);
    expect(reads('voice_notes').at(-1)).toContain('heard_by_coach_at.is.null');

    await page.getByRole('link', { name: 'All clients' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Clients', exact: true })).toBeVisible();
    expect(attempted).toEqual([]);
  });

  test('without health-data consent: nothing read, said in words', async ({ page }) => {
    const { asked } = await openDetail(page, `/coach/clients/${MEI}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Mei Chen' })).toBeVisible();
    await expect(page.getByRole('paragraph').filter({ hasText: /^Nothing to show$/ })).toBeVisible();
    await expect(page.getByText(/haven’t given consent to share health data/)).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    const paths = asked.map((a) => a.split('?')[0] ?? '');
    expect(paths.filter((a) => /week_items|feedback|voice_notes|reflections|rest_days/.test(a))).toEqual([]);
  });

  test('an invite: nothing yet, said in words', async ({ page }) => {
    await openDetail(page, `/coach/clients/${SAM}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Sam Patel' })).toBeVisible();
    await expect(page.getByText(/haven’t accepted the invite yet/)).toBeVisible();
  });

  test('marking heard fails: the note goes back to unheard, with a way to try again', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}`, { heardStatus: 500 });
    const feed = page.getByRole('region', { name: 'What they shared' });
    await feed.getByRole('button', { name: 'Mark heard' }).click();
    await expect(feed.getByRole('alert')).toHaveText('Couldn’t mark it heard. Try again.');
    await expect(feed.getByRole('button', { name: 'Mark heard' })).toBeVisible();
    await expect(feed.getByText('Heard', { exact: true })).toHaveCount(1);
  });

  test('a voice note older than the twelve weeks, still to hear, is there to mark', async ({ page }) => {
    const old: Voice = {
      id: 60,
      feedback_id: null,
      duration_sec: 20,
      mime_type: 'audio/mp4',
      heard_by_coach_at: null,
      created_at: `${date(-100)}T10:00:00Z`,
    };
    await openDetail(page, `/coach/clients/${ANA}`, { voice: [...VOICE, old] });
    const feed = page.getByRole('region', { name: 'What they shared' });
    await expect(feed.getByRole('button', { name: 'Mark heard' })).toHaveCount(2);
    await expect(feed.getByRole('heading', { level: 3 }).last()).toHaveText(/^Monday,? 7 September$/);
  });

  test('an ended link: the weeks end on its last day', async ({ page }) => {
    const { weeks } = await openDetail(page, `/coach/clients/${LEO}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Leo Park' })).toBeVisible();
    await expect(page.getByText('Coaching ended on 17 October, so these weeks end then.')).toBeVisible();
    const heat = page.getByRole('table', {
      name: 'Practice on each day of the last 12 weeks, a column per week',
    });
    await expect(heat.getByRole('cell', { name: /Sat,? 17 Oct: \d of \d done/ })).toBeVisible();
    await expect(heat.getByRole('cell', { name: /Sun,? 18 Oct: After coaching ended/ })).toBeVisible();
    expect(
      weeks
        .map((w) => w.to_date)
        .sort()
        .at(-1),
    ).toBe('2026-10-17');
  });

  test('a failed load says so calmly, and trying again works', async ({ page }) => {
    const { summary } = await openDetail(page, `/coach/clients/${ANA}`, { summaryDown: true });
    await expect(page.getByText('This client didn’t load')).toBeVisible();
    summary.down = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'What they shared' })).toBeVisible();
  });

  test('a malformed link: not one of your clients, nothing asked', async ({ page }) => {
    const { asked } = await openDetail(page, '/coach/clients/not-a-client');
    await expect(page.getByText('Not one of your clients')).toBeVisible();
    expect(asked.filter((a) => a.includes('coach_client_summary?') && a.includes('client_id='))).toEqual([]);
  });

  test('a link to someone the coach doesn’t coach: a calm dead end, asked once', async ({ page }) => {
    const { asked } = await openDetail(page, '/coach/clients/00000000-0000-4000-8000-0000000000ff');
    await expect(page.getByText('Not one of your clients')).toBeVisible();
    await expect(page.getByRole('link', { name: 'All clients' })).toBeVisible();
    expect(asked.filter((a) => a.includes('coach_client_summary') && a.includes('client_id='))).toHaveLength(
      1,
    );
  });

  test('in Spanish, with dark mode', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openDetail(page, `/coach/clients/${ANA}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Lo que ha compartido' })).toBeVisible();
    await expect(page.getByText('Saludo al sol · se sintió con soltura').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Marcar como escuchada' })).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('a pulse while the page is open brings in what the client just sent', async ({ page }) => {
    const { realtime, voice } = await openDetail(page, `/coach/clients/${ANA}`);
    await expect(page.getByRole('button', { name: 'Mark heard' })).toHaveCount(1);
    await expect.poll(() => realtime.joined()).toBe(true);
    voice.notes = [
      {
        id: 72,
        feedback_id: null,
        duration_sec: 12,
        mime_type: 'audio/mp4',
        heard_by_coach_at: null,
        created_at: `${TODAY}T09:30:00Z`,
      },
      ...VOICE,
    ];
    realtime.pulse();
    await expect(page.getByRole('button', { name: 'Mark heard' })).toHaveCount(2);
  });

  test('a pulse also brings in a session booked meanwhile', async ({ page }) => {
    await page.clock.setFixedTime(SESSION_NOW);
    const { realtime, sessions } = await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Sessions' });
    await expect(section.getByRole('list').first().getByRole('listitem')).toHaveCount(2);
    await expect.poll(() => realtime.joined()).toBe(true);
    // As the Calendly sync will: a booking lands, and the database pulses.
    sessions.rows.push({
      id: 's-new',
      client_id: ANA,
      starts_at: '2026-12-17T15:00:00.000Z',
      ends_at: '2026-12-17T15:50:00.000Z',
      status: 'scheduled',
      source: 'calendly',
      meeting_url: null,
      note: null,
    });
    realtime.pulse();
    await expect(section.getByRole('list').first().getByRole('listitem')).toHaveCount(3);
  });

  test('on a phone nothing scrolls sideways: the twelve weeks fit', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDetail(page, `/coach/clients/${ANA}`);
    await expect(page.getByRole('heading', { level: 2, name: 'What they shared' })).toBeVisible();
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sideways).toBeLessThanOrEqual(0);
    // The twelve weeks fit a phone without a scrolling frame of their own (and so no extra tab stop).
    const heat = page.getByRole('table', {
      name: 'Practice on each day of the last 12 weeks, a column per week',
    });
    await expect(heat.getByRole('cell', { name: /Wed,? 16 Dec/ })).toBeInViewport();
    const frameOverflow = await page
      .locator('.heat-scroll')
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(frameOverflow).toBeLessThanOrEqual(0);
    await expect(page.getByRole('region', { name: /Practice on each day/ })).toHaveCount(0);
    await noSeriousAxeViolations(page);
  });

  test('@core rest days: the coach changes how many days a week the client can rest', async ({ page }) => {
    const { rest } = await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Rest days' });
    await expect(
      section.getByText(
        'How many days a week Ana Ruiz can mark as a rest day. A rest day never counts as missed.',
      ),
    ).toBeVisible();
    const days = section.getByRole('group', { name: 'Rest days a week' });
    await expect(days.getByRole('radio')).toHaveCount(8);
    await expect(days.getByRole('radio', { name: '2', exact: true })).toBeChecked();
    const save = section.getByRole('button', { name: 'Save rest days' });
    await expect(save).toBeDisabled();
    await days.getByText('4', { exact: true }).click();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(section.getByRole('status')).toHaveText('Saved. Ana Ruiz can rest 4 days a week.');
    expect(rest.saved).toEqual([{ client: ANA, days: 4 }]);
    await expect(days.getByRole('radio', { name: '4', exact: true })).toBeChecked();
    await expect(save).toBeDisabled();
    // None is a choice too.
    await days.getByText('0', { exact: true }).click();
    await save.click();
    await expect(section.getByRole('status')).toHaveText('Saved. Ana Ruiz can rest 0 days a week.');
    expect(rest.saved).toEqual([
      { client: ANA, days: 4 },
      { client: ANA, days: 0 },
    ]);
    await noSeriousAxeViolations(page);
  });

  test('rest days: a refusal and a failed save say so kindly, and keep the choice to try again', async ({
    page,
  }) => {
    const { rest } = await openDetail(page, `/coach/clients/${ANA}`, { restStatus: 500 });
    const section = page.getByRole('region', { name: 'Rest days' });
    const days = section.getByRole('group', { name: 'Rest days a week' });
    const save = section.getByRole('button', { name: 'Save rest days' });
    await days.getByText('3', { exact: true }).click();
    await save.click();
    await expect(section.getByRole('alert')).toHaveText(
      'That didn’t save. Check the connection and try again.',
    );
    await expect(days.getByRole('radio', { name: '3', exact: true })).toBeChecked();
    rest.status = 0;
    await save.click();
    await expect(section.getByRole('alert')).toHaveText(
      'That didn’t save. Check the connection and try again.',
    );
    rest.status = 403;
    await save.click();
    await expect(section.getByRole('alert')).toHaveText(
      'Rest days can only change while coaching is active or paused.',
    );
    rest.status = 204;
    await save.click();
    await expect(section.getByRole('status')).toHaveText('Saved. Ana Ruiz can rest 3 days a week.');
    await expect(section.getByRole('alert')).toHaveText('');
    expect(rest.saved).toHaveLength(4);
  });

  test('rest days: a failed load offers a retry; an invite or an ended link has no section', async ({
    page,
  }) => {
    const { asked } = await openDetail(page, `/coach/clients/${ANA}`, { restLoadsDown: 2 });
    const section = page.getByRole('region', { name: 'Rest days' });
    await expect(section.getByText('Rest days couldn’t load just now.')).toBeVisible();
    await section.getByRole('button', { name: 'Try again' }).click();
    await expect(section.getByRole('heading', { name: 'Rest days' })).toBeFocused();
    await expect(section.getByRole('radio', { name: '2', exact: true })).toBeChecked();
    for (const who of [SAM, LEO]) {
      await page.goto(`/coach/clients/${who}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Private notes' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Rest days' })).toHaveCount(0);
    }
    expect(asked.filter((a) => a.includes('select=rest_days_per_week') && !a.includes(ANA))).toEqual([]);
  });

  test('rest days in Spanish', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Días de descanso' });
    const days = section.getByRole('group', { name: 'Días de descanso a la semana' });
    await days.getByText('1', { exact: true }).click();
    await section.getByRole('button', { name: 'Guardar días de descanso' }).click();
    await expect(section.getByRole('status')).toHaveText(
      'Guardado. Ana Ruiz puede descansar 1 día a la semana.',
    );
  });

  test('rest days sit under points and streak; on a phone the eight numbers are an even four by two', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDetail(page, `/coach/clients/${ANA}`);
    const points = page.getByRole('region', { name: 'Points and streak' });
    const rest = page.getByRole('region', { name: 'Rest days' });
    await expect(rest.getByRole('radio')).toHaveCount(8);
    // Straight after points and streak, in the page's order as on screen.
    const next = await points.evaluate((el) => el.nextElementSibling?.querySelector('h2')?.textContent);
    expect(next).toBe('Rest days');
    // No visible label repeats the heading; the group keeps its name.
    await expect(rest.locator('span', { hasText: 'Rest days a week' })).toHaveCount(0);
    const boxes = await rest.locator('.segment').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), left: Math.round(r.left), width: r.width, height: r.height };
      }),
    );
    expect(boxes).toHaveLength(8);
    const rows = [...new Set(boxes.map((b) => b.top))];
    expect(rows).toHaveLength(2);
    for (const top of rows) expect(boxes.filter((b) => b.top === top)).toHaveLength(4);
    // The same columns in both rows, each a full tap target.
    expect(boxes.slice(4).map((b) => b.left)).toEqual(boxes.slice(0, 4).map((b) => b.left));
    for (const b of boxes) {
      expect(b.width).toBeGreaterThanOrEqual(44);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }

    // On a wide screen, one row.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect
      .poll(
        async () =>
          new Set(
            await rest
              .locator('.segment')
              .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top))),
          ).size,
      )
      .toBe(1);
  });

  test('points and streak: what the client sees, and the coach changes the streak type', async ({ page }) => {
    const { game } = await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Points and streak' });
    // 90 days from the first, each with its one practice done (90 × 20) and a reflection (15):
    // 1,815 points, level 8.
    await expect(section.getByRole('definition')).toHaveText(['8', '1,815', '13 weeks', '13 weeks']);
    await expect(section.getByRole('term')).toHaveText(['Level', 'Points', 'Streak', 'Best streak']);
    await expect(section.getByText('What they see in the app')).toBeVisible();
    const save = section.getByRole('button', { name: 'Save streak type' });
    await expect(save).toBeDisabled();
    await section.getByText('Daily with pause days').click();
    await expect(section.getByRole('radio', { name: 'Daily with pause days' })).toHaveAccessibleDescription(
      'Each day they practise adds one. A few days off a month keep it going.',
    );
    await section.getByRole('group', { name: 'Pause days a month' }).getByText('3', { exact: true }).click();
    await save.click();
    await expect(section.getByRole('status')).toHaveText('Saved.');
    expect(game.saved).toEqual([{ client: ANA, mode: 'protected', target: 5, pauses: 3 }]);
    // Read again: the streak now counts days.
    await expect(section.getByRole('definition').nth(2)).toHaveText('90 days');
    await expect(section.getByRole('button', { name: 'Save streak type' })).toBeDisabled();
  });

  test('points and streak: a refused save says so and keeps what was stored', async ({ page }) => {
    const { game } = await openDetail(page, `/coach/clients/${ANA}`, { gameStatus: 403 });
    const section = page.getByRole('region', { name: 'Points and streak' });
    await section.getByText('Off', { exact: true }).click();
    await section.getByRole('button', { name: 'Save streak type' }).click();
    await expect(section.getByRole('alert')).toHaveText(
      'Only an active or paused client’s streak can change.',
    );
    await expect(section.getByRole('status')).toHaveText('');
    expect(game.saved).toHaveLength(1);
    await expect(section.getByRole('definition').nth(2)).toHaveText('13 weeks');
  });

  test('points and streak: without consent only the settings; an ended link only what it scored', async ({
    page,
  }) => {
    const { asked } = await openDetail(page, `/coach/clients/${MEI}`);
    const section = page.getByRole('region', { name: 'Points and streak' });
    await expect(section.getByRole('button', { name: 'Save streak type' })).toBeVisible();
    await expect(section.getByRole('definition')).toHaveCount(0);
    await expect(section.getByText('Their points stay private until they give consent.')).toBeVisible();
    expect(asked.filter((a) => a.includes('progress_days'))).toEqual([]);
    await page.goto(`/coach/clients/${LEO}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Leo Park' })).toBeVisible();
    // 30 days, 18 September to 17 October, each with its practice done, and one reflection in
    // those weeks (the fixture's others are later): 615 points, level 4.
    await expect(page.getByRole('region', { name: 'Points and streak' }).getByRole('definition')).toHaveText([
      '4',
      '615',
      '5 weeks',
      '5 weeks',
      'Weekly',
    ]);
    await expect(page.getByRole('region', { name: 'Points and streak' }).getByRole('term').nth(2)).toHaveText(
      'Streak when coaching ended',
    );
    await expect(page.getByRole('button', { name: 'Save streak type' })).toHaveCount(0);
  });

  test('points and streak: an ended link scores by the settings it kept, not the client’s now', async ({
    page,
  }) => {
    const { asked } = await openDetail(page, '/coach');
    await expect(page.getByRole('link', { name: 'Ana Ruiz' })).toBeVisible();
    // The link kept a daily streak when it ended; the client's own settings (weekly) are another
    // coach's to read now.
    let kept = '';
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('client_id') === `eq.${LEO}`) {
        kept = decodeURIComponent(url.search);
        await json(200, { ended_streak_mode: 'daily', ended_weekly_target: 5, ended_pause_days: 2 })(route);
      } else await route.fallback();
    });
    await page.goto(`/coach/clients/${LEO}`);
    // Scored daily: 30 days in a row, each with its practice done; the points don't depend on it.
    await expect(page.getByRole('region', { name: 'Points and streak' }).getByRole('definition')).toHaveText([
      '4',
      '615',
      '30 days',
      '30 days',
      'Daily',
    ]);
    expect(kept).toContain(`coach_id=eq.${COACH_ID}`);
    expect(asked.filter((a) => a.includes('client_settings') && a.includes(LEO))).toEqual([]);
  });

  test('points and streak: a save refused because the link just ended shows what the link kept', async ({
    page,
  }) => {
    const { asked } = await openDetail(page, '/coach', { gameStatus: 403 });
    await expect(page.getByRole('link', { name: 'Ana Ruiz' })).toBeVisible();
    let ended = false;
    await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, async (route) => {
      const id = new URL(route.request().url()).searchParams.get('client_id')?.replace('eq.', '');
      const rows = SUMMARY.filter((r) => !id || r.client_id === id).map((r) =>
        r.client_id === ANA && ended
          ? { ...r, status: 'ended', ends_on: TODAY, ended_at: `${TODAY}T09:00:00Z`, programme_id: null }
          : r,
      );
      await json(200, rows)(route);
    });
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, async (route) => {
      const url = new URL(route.request().url());
      if (
        url.searchParams.get('client_id') === `eq.${ANA}` &&
        url.searchParams.get('select')?.includes('ended_')
      )
        await json(200, { ended_streak_mode: 'none', ended_weekly_target: 5, ended_pause_days: 2 })(route);
      else await route.fallback();
    });
    await page.getByRole('link', { name: 'Ana Ruiz' }).click();
    const section = page.getByRole('region', { name: 'Points and streak' });
    await expect(section.getByRole('definition').nth(2)).toHaveText('13 weeks');
    // The link ends elsewhere; the coach saves.
    ended = true;
    const before = asked.length;
    await section.getByText('Off', { exact: true }).click();
    await section.getByRole('button', { name: 'Save streak type' }).click();
    await expect(section.getByRole('button', { name: 'Save streak type' })).toHaveCount(0);
    // The figures as the ended link kept them: its streak type (Off), not the client's (Weekly).
    await expect(section.getByRole('definition')).toHaveText(['8', '1,815', 'Off', 'Off']);
    await expect(section.getByRole('term').nth(2)).toHaveText('Streak when coaching ended');
    // The client's own settings are never read again once the save was refused.
    expect(asked.slice(before).filter((a) => a.includes('GET /rest/v1/client_settings'))).toEqual([]);
  });

  test('points and streak: the history is read only within the link', async ({ page }) => {
    const history: { client: string; from_date: string; to_date: string }[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/rpc/progress_days'))
        history.push(r.postDataJSON() as { client: string; from_date: string; to_date: string });
    });
    const { asked } = await openDetail(page, `/coach/clients/${LEO}`);
    await expect(page.getByRole('region', { name: 'Points and streak' }).getByRole('definition')).toHaveCount(
      5,
    );
    const froms = history.map((h) => h.from_date).sort();
    const tos = history.map((h) => h.to_date).sort();
    expect(history.every((h) => h.client === LEO)).toBe(true);
    expect(froms[0]).toBe(date(-89));
    expect(tos.at(-1)).toBe('2026-10-17');
    // The reflections of the link's weeks: from the Monday of its first week to its last day.
    const reflections = asked.filter((a) => a.includes('reflections') && a.includes('select=week_start'));
    expect(reflections.at(-1)).toContain(`client_id=eq.${LEO}`);
    expect(reflections.at(-1)).toContain('week_start=gte.2026-09-14');
    expect(reflections.at(-1)).toContain('week_start=lte.2026-10-17');
  });

  test('points and streak: an invite has no section and nothing is read for it', async ({ page }) => {
    const { asked } = await openDetail(page, `/coach/clients/${SAM}`);
    await expect(page.getByText(/haven’t accepted the invite yet/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Points and streak' })).toHaveCount(0);
    expect(asked.filter((a) => /client_settings|progress_days/.test(a))).toEqual([]);
  });

  test('points and streak: a save that fails says so, and trying again saves', async ({ page }) => {
    const { game } = await openDetail(page, `/coach/clients/${ANA}`, { gameStatus: 500 });
    const section = page.getByRole('region', { name: 'Points and streak' });
    await section.getByText('Daily', { exact: true }).click();
    await section.getByRole('button', { name: 'Save streak type' }).click();
    await expect(section.getByRole('alert')).toHaveText('Couldn’t save. Check the connection and try again.');
    // What was chosen stays chosen, ready to send again; changing it clears the message.
    await expect(section.getByRole('radio', { name: 'Daily', exact: true })).toBeChecked();
    await section.getByText('Off', { exact: true }).click();
    await expect(section.getByRole('alert')).toHaveText('');
    // Back again, and the same choice saves.
    game.status = 204;
    await section.getByRole('button', { name: 'Save streak type' }).click();
    await expect(section.getByRole('status')).toHaveText('Saved.');
    await expect(section.getByRole('alert')).toHaveText('');
    await expect(section.getByRole('definition').nth(2)).toHaveText('Off');
    expect(game.saved).toEqual([
      { client: ANA, mode: 'daily', target: 5, pauses: 2 },
      { client: ANA, mode: 'none', target: 5, pauses: 2 },
    ]);
  });

  test('points and streak: the history fails to load, the streak can still be set', async ({ page }) => {
    const { game } = await openDetail(page, `/coach/clients/${ANA}`, { historyDown: true });
    const section = page.getByRole('region', { name: 'Points and streak' });
    await expect(section.getByText('Points couldn’t load just now.')).toBeVisible();
    await expect(section.getByRole('button', { name: 'Save streak type' })).toBeVisible();
    game.historyDown = false;
    await section.getByRole('button', { name: 'Try again' }).click();
    await expect(section.getByRole('definition')).toHaveText(['8', '1,815', '13 weeks', '13 weeks']);
  });

  test('points and streak: in Spanish, with the form open, nothing for axe', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Puntos y racha' });
    await expect(section.getByRole('definition')).toHaveText(['8', '1815', '13 semanas', '13 semanas']);
    await section.getByText('Diaria con pausas').click();
    await expect(section.getByRole('group', { name: 'Días de pausa al mes' })).toBeVisible();
    await expect(section.getByRole('radio', { name: 'Diaria con pausas' })).toHaveAccessibleDescription(
      'Cada día que practica suma uno. Unos pocos días libres al mes no la cortan.',
    );
    await noSeriousAxeViolations(page);
  });

  test('a voice note plays from a URL asked for on Play, one note at a time, with 1.5× to hand', async ({
    page,
  }) => {
    const { played } = await openDetail(page, `/coach/clients/${ANA}`);
    const feed = page.getByRole('region', { name: 'What they shared' });
    // Each player is named by when the note was sent and how long it is.
    const first = feed.getByRole('group', { name: /^Voice note at \d\d:\d\d, 0:34 long$/ });
    const second = feed.getByRole('group', { name: /^Voice note at \d\d:\d\d, 1:15 long$/ });
    // Nothing asked until Play.
    expect(played.asked).toEqual([]);
    await first.getByRole('button', { name: 'Play' }).click();
    await expect(first.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect.poll(() => played.asked).toEqual([{ note_id: 71 }]);
    await expect.poll(() => played.files).toBeGreaterThan(0);
    const fast = first.getByRole('button', { name: '1.5× speed' });
    await expect(fast).toHaveAttribute('aria-pressed', 'false');
    await fast.click();
    await expect(fast).toHaveAttribute('aria-pressed', 'true');
    // Starting another note pauses this one (thirty seconds of audio: it hasn't ended on its own).
    await second.getByRole('button', { name: 'Play' }).click();
    await expect(second.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(first.getByRole('button', { name: 'Play' })).toBeVisible();
    await expect.poll(() => played.asked).toEqual([{ note_id: 71 }, { note_id: 70 }]);
    // Back to the first: it carries on with the URL it has, without asking again.
    await first.getByRole('button', { name: 'Play' }).click();
    await expect(first.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(second.getByRole('button', { name: 'Play' })).toBeVisible();
    await first.getByRole('button', { name: 'Pause' }).click();
    await expect(first.getByRole('button', { name: 'Play' })).toBeVisible();
    expect(played.asked).toHaveLength(2);
  });

  test('a video note is watched inline from a URL asked for on Watch, and says how long it is kept', async ({
    page,
  }) => {
    const video: Voice = {
      id: 72,
      feedback_id: null,
      duration_sec: 12,
      mime_type: 'video/webm',
      heard_by_coach_at: null,
      created_at: `${TODAY}T09:30:00Z`,
    };
    const { played } = await openDetail(page, `/coach/clients/${ANA}`, { voice: [...VOICE, video] });
    const feed = page.getByRole('region', { name: 'What they shared' });
    const player = feed.getByRole('group', { name: /^Video note at \d\d:\d\d, 0:12 long$/ });
    await expect(player).toBeVisible();
    await expect(feed.getByText(/Kept until/)).toBeVisible();
    expect(played.asked).toEqual([]);
    await player.getByRole('button', { name: /^(Watch|Download)$/ }).click();
    await expect.poll(() => played.asked).toEqual([{ note_id: 72 }]);
    // Where the browser plays WebM the video opens in place; elsewhere it downloads.
    await expect(player.getByRole('button', { name: /^(Hide video|Download)$/ })).toBeVisible();
  });

  test('a URL with too little time left is asked for again on Play, and the note carries on', async ({
    page,
  }) => {
    await page.clock.install();
    const { played } = await openDetail(page, `/coach/clients/${ANA}`);
    const first = page
      .getByRole('region', { name: 'What they shared' })
      .getByRole('group', { name: /0:34 long$/ });
    await first.getByRole('button', { name: 'Play' }).click();
    await expect(first.getByText(/^0:0[1-9] of 0:34$/)).toBeVisible({ timeout: 10_000 });
    await first.getByRole('button', { name: 'Pause' }).click();
    await expect.poll(() => played.asked).toHaveLength(1);
    // Eight minutes on: under three are left on the URL, too few for the longest note.
    await page.clock.runFor(8 * 60_000);
    await first.getByRole('button', { name: 'Play' }).click();
    await expect.poll(() => played.asked).toHaveLength(2);
    await expect(first.getByRole('button', { name: 'Pause' })).toBeVisible();
    // From where it was, not from the top.
    await expect(first.getByText(/^0:0[1-9] of 0:34$/)).toBeVisible();
  });

  test('a voice note no longer the coach’s to hear says so calmly', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}`, { voiceUrlStatus: 403 });
    const first = page
      .getByRole('region', { name: 'What they shared' })
      .getByRole('group', { name: /0:34 long$/ });
    await first.getByRole('button', { name: 'Play' }).click();
    await expect(first.getByRole('status')).toHaveText('This note isn’t available any more.');
    await expect(first.getByRole('alert')).toHaveCount(0);
  });

  test('a voice note still uploading says so; a failed one says try again', async ({ page }) => {
    const { played } = await openDetail(page, `/coach/clients/${ANA}`, { voiceUrlStatus: 404 });
    const feed = page.getByRole('region', { name: 'What they shared' });
    await feed.getByRole('button', { name: 'Play' }).first().click();
    await expect(feed.getByRole('status').filter({ hasText: /\S/ })).toHaveText(
      'Still on its way. Try again in a minute.',
    );
    played.status = 500;
    await feed.getByRole('button', { name: 'Play' }).first().click();
    await expect(feed.getByRole('alert').filter({ hasText: /\S/ })).toHaveText(
      'Couldn’t play it. Try again.',
    );
    played.status = 200;
    await feed.getByRole('button', { name: 'Play' }).first().click();
    await expect(feed.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(feed.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
    await expect.poll(() => played.asked).toHaveLength(3);
  });

  test('a note in a format this browser can’t play offers the download at once, fetched on Download', async ({
    page,
  }) => {
    // A browser that plays MP4 but not WebM (an older Safari).
    await page.addInitScript(() => {
      HTMLMediaElement.prototype.canPlayType = (type: string) => (type.includes('webm') ? '' : 'maybe');
    });
    const { played } = await openDetail(page, `/coach/clients/${ANA}`);
    const feed = page.getByRole('region', { name: 'What they shared' });
    const webm = feed.getByRole('group', { name: /0:34/ });
    await expect(webm.getByRole('status')).toHaveText('This browser can’t play it.');
    await expect(webm.getByRole('button', { name: 'Play' })).toHaveCount(0);
    // The MP4 note plays as usual: no word about its format, no download.
    const mp4 = feed.getByRole('group', { name: /1:15/ });
    await expect(mp4.getByRole('button', { name: 'Play' })).toBeVisible();
    await expect(mp4.getByRole('status')).toHaveText('');
    await expect(mp4.getByRole('button', { name: 'Download it' })).toHaveCount(0);
    // Nothing asked or fetched yet.
    expect(played.asked).toEqual([]);
    expect(played.files).toBe(0);
    // A download that isn't there yet, then one that fails: each says so, and Download stays.
    played.status = 404;
    await webm.getByRole('button', { name: 'Download it' }).click();
    await expect(webm.getByRole('status')).toHaveText('Still on its way. Try again in a minute.');
    played.status = 500;
    await webm.getByRole('button', { name: 'Download it' }).click();
    await expect(webm.getByRole('alert')).toHaveText('Couldn’t download it. Try again.');
    await expect(webm.getByRole('status')).toHaveText('This browser can’t play it.');
    played.status = 200;
    played.asked = [];
    await noSeriousAxeViolations(page);
    await page.route(`${BACKEND}/storage/v1/object/sign/voice-notes/**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'audio/webm',
        headers: { 'content-disposition': 'attachment; filename="note.webm"' },
        body: '',
      });
    });
    // The browser is sent to the file with `download=` (Storage then answers as an attachment).
    const file = page.waitForRequest((r) => r.url().includes('/object/sign/voice-notes/'));
    await webm.getByRole('button', { name: 'Download it' }).click();
    expect((await file).url()).toContain('download=');
    await expect(webm.getByRole('alert')).toHaveCount(0);
    await expect.poll(() => played.asked).toEqual([{ note_id: 71 }]);
  });

  test('private notes: the coach writes one, newest first, and deletes one after asking', async ({
    page,
  }) => {
    const { notes } = await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Private notes' });
    await expect(section.getByText('Only you can see these.')).toBeVisible();
    const list = section.getByRole('listitem');
    await expect(list).toHaveCount(1);
    // Line breaks kept.
    expect(await list.first().locator('.client-note-body').innerText()).toBe(
      'Prefers mornings.\nAsk about the knee.',
    );
    const input = section.getByLabel('New note');
    const save = section.getByRole('button', { name: 'Save note' });
    await expect(save).toBeDisabled();
    await input.fill('  Sleep is better since the evening breathwork.  ');
    await save.click();
    await expect(list).toHaveCount(2);
    await expect(list.first()).toContainText('Sleep is better since the evening breathwork.');
    await expect(input).toHaveValue('');
    // Focus comes back to the text for the next note.
    await expect(input).toBeFocused();
    // In the coach's own name, filed under the programme running now, trimmed, with a write id.
    expect(notes.added).toEqual([
      {
        coach_id: COACH_ID,
        client_generated_id: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
        client_id: ANA,
        programme_id: 'prog-2',
        body: 'Sleep is better since the evening breathwork.',
      },
    ]);
    // Deleting asks first, and focus follows: into the question, back to Delete on keeping it.
    const older = list.last();
    const del = older.getByRole('button', { name: 'Delete', exact: true });
    await del.click();
    await expect(older.getByRole('group', { name: 'Delete this note?' })).toBeVisible();
    await expect(older.getByRole('button', { name: 'Keep it' })).toBeFocused();
    await older.getByRole('button', { name: 'Keep it' }).click();
    await expect(del).toBeFocused();
    expect(notes.deleted).toEqual([]);
    await del.click();
    await older.getByRole('button', { name: 'Delete note' }).click();
    await expect(list).toHaveCount(1);
    expect(notes.deleted).toEqual(['90']);
    // The note is gone; focus goes to the section, not the page.
    await expect(section.getByRole('heading', { name: 'Private notes' })).toBeFocused();
    await noSeriousAxeViolations(page);
  });

  test('private notes: near the limit the room left shows; past it nothing is cut and it can’t be saved', async ({
    page,
  }) => {
    const { notes } = await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Private notes' });
    const input = section.getByLabel('New note');
    const save = section.getByRole('button', { name: 'Save note' });
    await input.fill('a'.repeat(3000));
    await expect(section.getByText(/characters? left/)).toHaveCount(0);
    await input.fill('a'.repeat(3700));
    await expect(section.getByText('300 characters left')).toBeVisible();
    await input.fill('a'.repeat(4003));
    // Kept whole, so the coach sees what would be lost.
    await expect(input).toHaveValue('a'.repeat(4003));
    // Said once as it goes over; the count that changes with each key is the field's description.
    await expect(section.getByRole('alert')).toHaveText('This note is over the 4,000-character limit.');
    await expect(input).toHaveAccessibleDescription('3 characters over the 4,000 limit. Shorten it to save.');
    await input.press('a');
    await expect(input).toHaveAccessibleDescription('4 characters over the 4,000 limit. Shorten it to save.');
    await expect(section.getByRole('alert')).toHaveText('This note is over the 4,000-character limit.');
    await input.press('Backspace');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeDisabled();
    await input.press('Backspace');
    await input.press('Backspace');
    await input.press('Backspace');
    await expect(section.getByText('0 characters left')).toBeVisible();
    await save.click();
    await expect(section.getByRole('listitem')).toHaveCount(2);
    expect(notes.added.map((n) => (n.body as string).length)).toEqual([4000]);
    await noSeriousAxeViolations(page);
  });

  test('private notes: a note written in another tab shows here at once', async ({ page, context }) => {
    const other = await context.newPage();
    const here = await openDetail(page, `/coach/clients/${ANA}`);
    const there = await openDetail(other, `/coach/clients/${ANA}`);
    const list = page.getByRole('region', { name: 'Private notes' }).getByRole('listitem');
    await expect(list).toHaveCount(1);
    // Both tabs read one database: what the other tab writes is there for this one's next read.
    here.notes.rows.push({
      id: 120,
      client_id: ANA,
      client_generated_id: 'n-120',
      body: 'Written in the other tab.',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const section = other.getByRole('region', { name: 'Private notes' });
    await section.getByLabel('New note').fill('Written in the other tab.');
    await section.getByRole('button', { name: 'Save note' }).click();
    await expect(section.getByRole('listitem')).toHaveCount(2);
    expect(there.notes.added).toHaveLength(1);
    await expect(list).toHaveCount(2);
    await expect(list.first()).toContainText('Written in the other tab.');
  });

  test('private notes: a save that fails says so, keeps the text, and trying again saves it once', async ({
    page,
  }) => {
    const { notes } = await openDetail(page, `/coach/clients/${ANA}`, { noteSaves: [403, 'lost'] });
    const section = page.getByRole('region', { name: 'Private notes' });
    const input = section.getByLabel('New note');
    const save = section.getByRole('button', { name: 'Save note' });
    const list = section.getByRole('listitem');
    await expect(list).toHaveCount(1);
    await input.fill('Keep this.');
    await save.click();
    const alert = section.getByRole('alert');
    await expect(alert).toHaveText('Couldn’t save the note. Check the connection and try again.');
    await expect(input).toHaveValue('Keep this.');
    await expect(input).toBeFocused();
    await expect(list).toHaveCount(1);
    // Typing again clears the message, and makes it a new note.
    await input.press('End');
    await input.pressSequentially('!');
    await expect(alert).toHaveCount(0);
    // This one lands but its answer is lost: it says so, and trying again lands nothing more.
    await save.click();
    await expect(alert).toBeVisible();
    await save.click();
    await expect(alert).toHaveCount(0);
    await expect(input).toHaveValue('');
    await expect(list).toHaveCount(2);
    await expect(list.first()).toContainText('Keep this.!');
    const ids = notes.added.map((n) => n.client_generated_id);
    expect(ids).toHaveLength(3);
    expect(ids[1]).not.toBe(ids[0]);
    expect(ids[2]).toBe(ids[1]);
  });

  test('private notes: a delete that matches nothing says so; a failed load offers a retry', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${ANA}`, {
      noteDeleteRefused: true,
      noteLoads: [500, 500],
    });
    const section = page.getByRole('region', { name: 'Private notes' });
    await expect(section.getByText('Notes couldn’t load just now.')).toBeVisible();
    await section.getByRole('button', { name: 'Try again' }).click();
    const list = section.getByRole('listitem');
    await expect(list).toHaveCount(1);
    await expect(section.getByRole('heading', { name: 'Private notes' })).toBeFocused();
    await list.first().getByRole('button', { name: 'Delete', exact: true }).click();
    await list.first().getByRole('button', { name: 'Delete note' }).click();
    await expect(list.first().getByRole('alert')).toHaveText('Couldn’t delete the note. Try again.');
    await expect(list.first().getByRole('button', { name: 'Delete note' })).toBeFocused();
    await expect(list).toHaveCount(1);
  });

  test('private notes: an ended client’s are read-only; no consent or an invite still has them', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${LEO}`);
    const section = page.getByRole('region', { name: 'Private notes' });
    await expect(
      section.getByText('Coaching has ended, so these are read-only. Only you can see them.'),
    ).toBeVisible();
    await expect(section.getByRole('listitem')).toHaveCount(1);
    await expect(section.getByText('Finished strong.')).toBeVisible();
    await expect(section.getByLabel('New note')).toHaveCount(0);
    await expect(section.getByRole('button')).toHaveCount(0);
    for (const [id, name] of [
      [MEI, 'Mei Chen'],
      [SAM, 'Sam Patel'],
    ] as const) {
      await page.goto(`/coach/clients/${id}`);
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      const notes = page.getByRole('region', { name: 'Private notes' });
      await expect(notes.getByLabel('New note')).toBeVisible();
      await expect(notes.getByText('No notes yet.')).toBeVisible();
    }
  });

  test('private notes in Spanish', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Notas privadas' });
    await expect(section.getByText('Solo tú puedes verlas.')).toBeVisible();
    await expect(section.getByRole('button', { name: 'Guardar nota' })).toBeDisabled();
    await expect(section.getByRole('button', { name: 'Borrar', exact: true })).toBeVisible();
  });

  test('the pre-session brief: the last two weeks on one page, printed without the app around it', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as { printed: number }).printed = 0;
      window.print = () => {
        (window as unknown as { printed: number }).printed += 1;
      };
    });
    const { attempted } = await openDetail(page, `/coach/clients/${ANA}`);
    await page.getByRole('link', { name: 'Pre-session brief' }).click();
    await expect(page).toHaveURL(new RegExp(`/coach/clients/${ANA}/brief$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz: pre-session brief' })).toBeFocused();
    const fortnight = page.getByRole('region', { name: 'Last two weeks' });
    // Today's practice, not yet done, isn't counted as due: the day is still under way.
    await expect(fortnight.getByRole('listitem').first()).toHaveText(
      'Practised on 9 of 12 days with something due. The two weeks before: 11 of 14.',
    );
    await expect(fortnight.getByText('Took 1 rest day.')).toBeVisible();
    await expect(fortnight.getByText(/^Feeling on average: [\d.]+ out of 5\./)).toBeVisible();
    const ask = page.getByRole('region', { name: 'Worth asking about' });
    await expect(ask).toContainText('Box breathing: 1 of 6 times in the last 28 days.');
    // The voice note to hear is said once, with what needs attention.
    await expect(page.getByText('Voice or video note waiting')).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: /^Weekly reflection, week of / })
        .getByText('A good week, slept better.'),
    ).toBeVisible();
    const said = page.getByRole('region', { name: 'In their words' });
    await expect(said.getByText('Calmer than last week.')).toBeVisible();
    // How they felt in words, as on their page, not a number.
    await expect(said.getByText(/Sun salute · felt [a-z]+$/)).toBeVisible();
    await expect(page).toHaveTitle('Ana Ruiz: pre-session brief');
    const notes = page.getByRole('region', { name: 'Your notes' });
    await expect(notes.getByText(/Prefers mornings\./)).toBeVisible();
    await page.getByRole('button', { name: 'Print' }).click();
    expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
    await noSeriousAxeViolations(page);
    // On paper: the brief alone.
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden();
    await expect(page.getByRole('link', { name: 'Back to their page' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Coach', exact: true })).toBeHidden();
    await expect(page.locator('.coach-bar .logo')).toBeVisible();
    await expect(fortnight).toBeVisible();
    expect(attempted).toEqual([]);
    // Dark on screen still prints as ink on paper.
    await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
    const ink = await page.getByRole('heading', { level: 1 }).evaluate((h) => getComputedStyle(h).color);
    await page.emulateMedia({ media: 'screen', colorScheme: 'light' });
    expect(ink).toBe(
      await page.getByRole('heading', { level: 1 }).evaluate((h) => getComputedStyle(h).color),
    );
    await page.emulateMedia({ media: 'screen' });
    await page.getByRole('link', { name: 'Back to their page' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz' })).toBeVisible();
  });

  test('links to the client’s programme, and the editor leads back', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    await page.getByRole('link', { name: 'Programme', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/coach/clients/${ANA}/programme$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz’s programme' })).toBeFocused();
    await page.getByRole('link', { name: 'Back to Ana Ruiz' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz' })).toBeFocused();
  });

  test('the pre-session brief without consent: who they are and your notes, nothing they logged', async ({
    page,
  }) => {
    const { asked } = await openDetail(page, `/coach/clients/${MEI}/brief`);
    await expect(page.getByRole('heading', { level: 1, name: 'Mei Chen: pre-session brief' })).toBeVisible();
    await expect(
      page.getByText(
        'They haven’t given consent to share health data, so their practice and feelings stay private.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'Last two weeks' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Your notes' }).getByText('No notes yet.')).toBeVisible();
    for (const table of ['feedback', 'voice_notes', 'reflections', 'rest_days'])
      expect(asked.filter((a) => a.includes(`/rest/v1/${table}`))).toEqual([]);
  });

  test('the pre-session brief in Spanish', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openDetail(page, `/coach/clients/${ANA}/brief`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Ana Ruiz: resumen previo a la sesión' }),
    ).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Últimas dos semanas' }).getByText('Se tomó 1 día de descanso.'),
    ).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Para conversar' })
        .getByText('Respiración cuadrada: 1 de 6 veces en los últimos 28 días.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Imprimir' })).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('the pre-session brief of an ended link: up to its last day', async ({ page }) => {
    await openDetail(page, `/coach/clients/${LEO}/brief`);
    await expect(page.getByRole('heading', { level: 1, name: 'Leo Park: pre-session brief' })).toBeVisible();
    await expect(page.getByText(/^As of Saturday,? 17 October 2026$/)).toBeVisible();
    // Its last day is over, so it counts in full (14 days), done or not.
    await expect(
      page.getByRole('region', { name: 'Last two weeks' }).getByRole('listitem').first(),
    ).toHaveText('Practised on 10 of 14 days with something due. The two weeks before: 11 of 14.');
    await expect(
      page.getByRole('region', { name: 'Your notes' }).getByText('Finished strong.'),
    ).toBeVisible();
  });

  test('health information: the answers now, what changed, the earlier version; opening it clears the flag', async ({
    page,
  }) => {
    const { health, asked, realtime } = await openDetail(page, '/coach');
    await expect(page.getByRole('link', { name: 'Ana Ruiz' })).toBeVisible();
    const summaries = await raiseHealthFlag(page, health);
    // Held until the flag has been seen on the page.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`${BACKEND}/rest/v1/rpc/mark_health_seen`, async (route) => {
      await held;
      await route.fallback();
    });
    await page.getByRole('link', { name: 'Ana Ruiz' }).click();
    await expect(page.getByText('Health info updated')).toBeVisible();
    const section = page.getByRole('region', { name: 'Health information' });
    await expect(section.getByText('Updated on 13 December 2026')).toBeVisible();
    const injury = section.getByRole('definition').first();
    await expect(injury).toHaveText('No · was Yes');
    await expect(section.getByRole('term').last()).toHaveText('What they added · changed');
    // Blank details are no details.
    await expect(section.getByRole('definition').last()).toHaveText('Nothing added');
    await section.getByText('1 earlier version').click();
    await expect(section.getByText('Hide the earlier version')).toBeVisible();
    await expect(section.getByText('Answered on 19 September 2026')).toBeVisible();
    await expect(section.getByText('Left knee, from running.')).toBeVisible();
    release();
    // The version shown, once; then the flag goes, and the refetch after it marks nothing more.
    await expect.poll(() => health.seen).toEqual([{ client: ANA, seen_id: 12 }]);
    await expect(page.getByText('Health info updated')).toBeHidden();
    expect(asked).toContain(
      `GET /rest/v1/screenings?select=id,based_on_id,has_injury,has_condition,is_pregnant,details,created_at&client_id=eq.${ANA}&order=id.desc`,
    );
    await noSeriousAxeViolations(page);
    // A new version while the page sits open: shown, but not marked seen, so the flag comes back.
    health.rows.push({
      id: 13,
      client_id: ANA,
      based_on_id: 12,
      has_injury: false,
      has_condition: false,
      is_pregnant: true,
      details: null,
      created_at: `${TODAY}T07:00:00Z`,
    });
    const before = summaries.count;
    realtime.pulse();
    await expect(section.getByText('Updated on 16 December 2026')).toBeVisible();
    await expect(page.getByText('Health info updated')).toBeVisible();
    await expect.poll(() => summaries.count).toBeGreaterThan(before);
    expect(health.seen).toHaveLength(1);
  });

  test('health information: dates in the client’s own zone; nothing marked when nothing is new; none without consent', async ({
    page,
  }) => {
    const { health, asked } = await openDetail(page, `/coach/clients/${LEO}`);
    const section = page.getByRole('region', { name: 'Health information' });
    await expect(section.getByText('Answered on 20 July 2026')).toBeVisible();
    await expect(section.getByRole('definition').nth(1)).toHaveText('Yes');
    await expect(section.getByText(/earlier version/)).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(health.seen).toEqual([]);
    await page.goto(`/coach/clients/${MEI}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Mei Chen' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Health information' })).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(health.seen).toEqual([]);
    expect(asked.filter((a) => a.includes(MEI) && a.includes('screenings'))).toEqual([]);
  });

  test('health information: a refused "seen" leaves the flag; a failed load offers to try again', async ({
    page,
  }) => {
    let loads = 0;
    const { health, realtime } = await openDetail(page, '/coach');
    health.seenStatus = 403;
    const summaries = await raiseHealthFlag(page, health);
    // The first load and its one retry fail.
    await page.route(`${BACKEND}/rest/v1/screenings*`, async (route) => {
      loads += 1;
      if (loads <= 2) await json(500, { message: 'down' })(route);
      else await route.fallback();
    });
    await page.getByRole('link', { name: 'Ana Ruiz' }).click();
    const section = page.getByRole('region', { name: 'Health information' });
    await expect(section.getByText('Their health information couldn’t load just now.')).toBeVisible();
    expect(health.seen).toEqual([]);
    await section.getByRole('button', { name: 'Try again' }).click();
    await expect(section.getByRole('heading', { name: 'Health information' })).toBeFocused();
    await expect(section.getByText('Updated on 13 December 2026')).toBeVisible();
    await expect.poll(() => health.seen).toEqual([{ client: ANA, seen_id: 12 }]);
    // Refused: nothing changes, the flag stays for next time, and nothing is tried again.
    await expect(page.getByText('Health info updated')).toBeVisible();
    const before = summaries.count;
    realtime.pulse();
    await expect.poll(() => summaries.count).toBeGreaterThan(before);
    await page.waitForLoadState('networkidle');
    expect(health.seen).toHaveLength(1);
  });

  test('health information in Spanish, and first on the brief without the earlier versions', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Información de salud' });
    await expect(section.getByText('Actualizada el 13 de diciembre de 2026')).toBeVisible();
    await expect(section.getByRole('definition').first()).toHaveText('No · antes: Sí');
    await expect(section.getByText('1 versión anterior')).toBeVisible();
    await page.goto(`/coach/clients/${ANA}/brief`);
    const brief = page.getByRole('region', { name: 'Información de salud' });
    await expect(brief.getByText('Actualizada el 13 de diciembre de 2026')).toBeVisible();
    await expect(brief.getByText('1 versión anterior')).toHaveCount(0);
    // Before the fortnight: what keeps their practices safe comes first.
    const order = await page.getByRole('heading', { level: 2 }).allTextContents();
    expect(order.indexOf('Información de salud')).toBeLessThan(order.indexOf('Últimas dos semanas'));
    await noSeriousAxeViolations(page);
  });
});

test.describe('client detail: pause, resume, end, withdraw', () => {
  /** Answers the status and membership RPCs, and the summary with the status and membership they set. */
  async function routeStatus(
    page: Page,
    client: string,
    start: string,
    /** ok; lost: it landed, the answer didn't come; dropped: nothing landed, no answer. */
    answers: ('ok' | 'lost' | 'dropped' | { code: string; moveTo?: string })[] = [],
  ) {
    const state = { status: start, since: null as string | null, sent: [] as unknown[] };
    await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, async (route) => {
      const id = new URL(route.request().url()).searchParams.get('client_id')?.replace('eq.', '');
      // An ended link carries when it ended (the database stamps the moment), its programme ended.
      const rows = SUMMARY.map((r) =>
        r.client_id === client
          ? {
              ...r,
              status: state.status,
              member_since: state.since,
              ...(state.status === 'ended' && { ended_at: `${TODAY}T09:00:00Z`, programme_id: null }),
            }
          : r,
      );
      await json(200, id ? rows.filter((r) => r.client_id === id) : rows)(route);
    });
    // The link read back after a failure: its status and membership (`status,member_since`).
    await page.route(`${BACKEND}/rest/v1/coach_clients*`, async (route) => {
      const url = new URL(route.request().url());
      if (
        url.searchParams.get('client_id') === `eq.${client}` &&
        url.searchParams.get('select')?.startsWith('status')
      )
        await json(200, { status: state.status, member_since: state.since })(route);
      else await route.fallback();
    });
    // Membership takes the same answers from the same list.
    await page.route(`${BACKEND}/rest/v1/rpc/set_app_member`, async (route) => {
      const body = route.request().postDataJSON() as { client: string; member: boolean };
      state.sent.push(body);
      const a = answers.shift() ?? 'ok';
      if (typeof a === 'object') {
        if (a.moveTo) state.status = a.moveTo;
        await json(400, { code: a.code, message: 'only coaching that is open can change' })(route);
        return;
      }
      if (a === 'dropped') {
        await route.abort('failed');
        return;
      }
      state.since = body.member ? (state.since ?? TODAY) : null;
      if (a === 'lost') await route.abort('failed');
      else await route.fulfill({ status: 204 });
    });
    await page.route(`${BACKEND}/rest/v1/rpc/set_client_status`, async (route) => {
      const body = route.request().postDataJSON() as { client: string; new_status: string };
      state.sent.push(body);
      const a = answers.shift() ?? 'ok';
      if (typeof a === 'object') {
        if (a.moveTo) state.status = a.moveTo;
        await json(400, { code: a.code, message: 'invalid status change' })(route);
        return;
      }
      if (a === 'dropped') {
        await route.abort('failed');
        return;
      }
      state.status = body.new_status;
      if (a === 'lost') await route.abort('failed');
      else await route.fulfill({ status: 204 });
    });
    return state;
  }

  test('pauses, resumes and ends coaching, asking first each time', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    const state = await routeStatus(page, ANA, 'active');
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'Pause coaching' }).click();
    await expect(
      manage.getByText(
        'Pause coaching with Ana Ruiz? Nothing changes for them: their programme carries on and their days still count. They won’t show under Needs attention until you resume.',
      ),
    ).toBeVisible();
    await expect(manage.getByRole('button', { name: 'Keep as it is' })).toBeFocused();
    await manage.getByRole('button', { name: 'Pause it' }).click();
    await expect(manage.getByRole('status')).toHaveText('Coaching with Ana Ruiz is paused.');
    await expect(manage.getByRole('heading', { name: 'Coaching' })).toBeFocused();
    await expect(page.locator('.client-facts .client-dl')).toContainText('Paused');
    await manage.getByRole('button', { name: 'Resume coaching' }).click();
    await manage.getByRole('button', { name: 'Resume it' }).click();
    await expect(manage.getByRole('status')).toHaveText('Coaching with Ana Ruiz has resumed.');
    await manage.getByRole('button', { name: 'End coaching' }).click();
    await expect(
      manage.getByText(
        'End coaching with Ana Ruiz? Their programme stops now and they won’t be able to log anything more. You can still read their history, but not change it. This can’t be undone.',
      ),
    ).toBeVisible();
    await noSeriousAxeViolations(page);
    await manage.getByRole('button', { name: 'End coaching' }).click();
    await expect(manage.getByRole('status')).toHaveText('Coaching with Ana Ruiz has ended.');
    await expect(manage.getByRole('button')).toHaveCount(0);
    expect(state.sent).toEqual([
      { client: ANA, new_status: 'paused' },
      { client: ANA, new_status: 'active' },
      { client: ANA, new_status: 'ended' },
    ]);
  });

  test('keeping it as it is sends nothing and returns to the button', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    const state = await routeStatus(page, ANA, 'active');
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'End coaching' }).click();
    await manage.getByRole('button', { name: 'Keep as it is' }).click();
    await expect(manage.getByRole('button', { name: 'End coaching' })).toBeFocused();
    expect(state.sent).toEqual([]);
  });

  test('a lost answer: the link is checked, and a change that landed counts as done', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    const state = await routeStatus(page, ANA, 'active', ['lost']);
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'Pause coaching' }).click();
    await manage.getByRole('button', { name: 'Pause it' }).click();
    await expect(manage.getByRole('status')).toHaveText('Coaching with Ana Ruiz is paused.');
    expect(state.sent).toHaveLength(1);
  });

  test('nothing landed: it says so, the question stays with focus, and trying again works', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    const state = await routeStatus(page, ANA, 'active', ['dropped']);
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'Pause coaching' }).click();
    await manage.getByRole('button', { name: 'Pause it' }).click();
    await expect(manage.getByRole('alert')).toHaveText('That didn’t go through. Try again.');
    await expect(manage.getByRole('button', { name: 'Pause it' })).toBeFocused();
    await manage.getByRole('button', { name: 'Pause it' }).click();
    await expect(manage.getByRole('status')).toHaveText('Coaching with Ana Ruiz is paused.');
    expect(state.sent).toHaveLength(2);
  });

  test('a refusal for the sign-in says to sign in again', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    await routeStatus(page, ANA, 'active', [{ code: '42501' }]);
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'End coaching' }).click();
    await manage.getByRole('button', { name: 'End coaching' }).click();
    await expect(manage.getByRole('alert')).toHaveText(
      'That couldn’t be changed from this sign-in. Sign in again, then try once more.',
    );
    await expect(manage.getByRole('button', { name: 'End coaching' })).toBeFocused();
  });

  test('a change refused because the status moved on says so, and shows where it is now', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    await routeStatus(page, ANA, 'active', [{ code: '22023', moveTo: 'ended' }]);
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'Pause coaching' }).click();
    await manage.getByRole('button', { name: 'Pause it' }).click();
    await expect(manage.getByRole('alert')).toHaveText(
      'Their status had already changed to “Ended”, so nothing was done.',
    );
    await expect(manage.getByRole('button')).toHaveCount(0);
    await expect(manage.getByRole('heading', { name: 'Coaching' })).toBeFocused();
    await expect(page.locator('.client-facts .client-dl')).toContainText('Ended');
  });

  test('an invite can be withdrawn; sending it again is done from the client list', async ({ page }) => {
    await openDetail(page, `/coach/clients/${SAM}`);
    const state = await routeStatus(page, SAM, 'invited');
    const manage = page.getByRole('region', { name: 'Coaching' });
    await expect(
      manage.getByText('To send the invite again, invite them with the same email from your client list.'),
    ).toBeVisible();
    await manage.getByRole('button', { name: 'Withdraw invite' }).click();
    await expect(
      manage.getByText('Withdraw the invite to Sam Patel? They won’t be able to join from it.'),
    ).toBeVisible();
    // One thing at a time while asking.
    await expect(manage.getByText('To send the invite again', { exact: false })).toHaveCount(0);
    await manage.getByRole('button', { name: 'Withdraw it' }).click();
    // A withdrawn invite has no page: back to the client list, which says so.
    await expect(page).toHaveURL(/\/coach$/);
    await expect(page.getByRole('main').getByRole('status').first()).toHaveText(
      'The invite to Sam Patel has been withdrawn.',
    );
    expect(state.sent).toEqual([{ client: SAM, new_status: 'withdrawn' }]);
  });

  test('once coaching has ended there is nothing to change', async ({ page }) => {
    await openDetail(page, `/coach/clients/${LEO}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Leo Park' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Coaching' })).toHaveCount(0);
  });

  test('in Spanish', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openDetail(page, `/coach/clients/${ANA}`);
    await routeStatus(page, ANA, 'active');
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'Terminar el coaching' }).click();
    await expect(
      manage.getByText(
        '¿Terminar el coaching de Ana Ruiz? Su programa se detiene ahora y ya no podrá registrar nada más. Podrás seguir leyendo su historial, pero no cambiarlo. No se puede deshacer.',
      ),
    ).toBeVisible();
    await expect(manage.getByRole('button', { name: 'Dejarlo como está' })).toBeFocused();
  });

  test('makes a client an app member, brings them back, and ends a membership (DECISIONS 2026-12-24)', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    const state = await routeStatus(page, ANA, 'active');
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'Make app member' }).click();
    await expect(
      manage.getByText(
        'Make Ana Ruiz an app member? They keep the app and their programme, and move to App members on your list. Only a voice note will ask for you there. Payment is between you and them for now.',
      ),
    ).toBeVisible();
    await expect(manage.getByRole('button', { name: 'Keep as it is' })).toBeFocused();
    await manage.getByRole('button', { name: 'Make app member' }).click();
    await expect(manage.getByRole('status')).toHaveText('Ana Ruiz is now an app member.');
    await expect(page.locator('.client-facts .client-dl')).toContainText('App member');
    // A member isn't paused: only back to coaching, or an end.
    await expect(manage.getByRole('button', { name: 'Pause coaching' })).toHaveCount(0);
    await manage.getByRole('button', { name: 'Back to coaching' }).click();
    await manage.getByRole('button', { name: 'Bring back to coaching' }).click();
    await expect(manage.getByRole('status')).toHaveText('Ana Ruiz is back in coaching.');
    await expect(page.locator('.client-facts .client-dl')).toContainText('Active');
    await manage.getByRole('button', { name: 'Make app member' }).click();
    await manage.getByRole('button', { name: 'Make app member' }).click();
    await expect(manage.getByRole('status')).toHaveText('Ana Ruiz is now an app member.');
    await noSeriousAxeViolations(page);
    await manage.getByRole('button', { name: 'End coaching' }).click();
    await manage.getByRole('button', { name: 'End coaching' }).click();
    await expect(manage.getByRole('status')).toHaveText('Coaching with Ana Ruiz has ended.');
    await expect(manage.getByRole('button')).toHaveCount(0);
    expect(state.sent).toEqual([
      { client: ANA, member: true },
      { client: ANA, member: false },
      { client: ANA, member: true },
      { client: ANA, new_status: 'ended' },
    ]);
  });

  test('membership: a lost answer is checked, and a membership that landed counts as done', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    const state = await routeStatus(page, ANA, 'active', ['lost']);
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'Make app member' }).click();
    await manage.getByRole('button', { name: 'Make app member' }).click();
    await expect(manage.getByRole('status')).toHaveText('Ana Ruiz is now an app member.');
    await expect(manage.getByRole('alert')).toHaveText('');
    expect(state.sent).toEqual([{ client: ANA, member: true }]);
  });

  test('membership: refused because coaching ended meanwhile, it says so and offers nothing', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    await routeStatus(page, ANA, 'active', [{ code: '22023', moveTo: 'ended' }]);
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'Make app member' }).click();
    await manage.getByRole('button', { name: 'Make app member' }).click();
    await expect(manage.getByRole('alert')).toHaveText(
      'Their status had already changed to “Ended”, so nothing was done.',
    );
    await expect(manage.getByRole('button', { name: 'Make app member' })).toHaveCount(0);
  });

  test('membership in Spanish', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await openDetail(page, `/coach/clients/${ANA}`);
    await routeStatus(page, ANA, 'active');
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'Hacer miembro de la app' }).click();
    await expect(
      manage.getByText(
        '¿Hacer a Ana Ruiz miembro de la app? Conserva la app y su programa, y pasa a Miembros de la app en tu lista. Allí solo te avisará una nota de voz. Por ahora, el pago queda entre tú y esa persona.',
      ),
    ).toBeVisible();
  });
});

/**
 * Ana's newest screening is new to the coach until `mark_health_seen` names it (or a later one);
 * the summary says so, as the database would. Counts the summary reads.
 */
async function raiseHealthFlag(
  page: Page,
  health: { rows: { id: number; client_id: string }[]; seen: unknown[] },
) {
  const reads = { count: 0 };
  await page.route(`${BACKEND}/rest/v1/coach_client_summary*`, async (route) => {
    reads.count += 1;
    const id = new URL(route.request().url()).searchParams.get('client_id')?.replace('eq.', '');
    const newest = Math.max(...health.rows.filter((r) => r.client_id === ANA).map((r) => r.id));
    const seen = Math.max(0, ...health.seen.map((s) => (s as { seen_id: number }).seen_id));
    const rows = SUMMARY.filter((r) => !id || r.client_id === id).map((r) =>
      r.client_id === ANA ? { ...r, health_updated: newest > seen } : r,
    );
    await json(200, rows)(route);
  });
  return reads;
}

// Sessions on client detail: the coach in Madrid, Ana in London (an hour behind), a fixed now.
test.describe('client detail: sessions', () => {
  test.use({ timezoneId: 'Europe/Madrid' });

  const open = async (page: Page, client = ANA, options: Options = {}) => {
    await page.clock.setFixedTime(SESSION_NOW);
    const opened = await openDetail(page, `/coach/clients/${client}`, options);
    const section = page.getByRole('region', { name: 'Sessions' });
    await expect(section.getByRole('heading', { name: 'Past' })).toBeVisible();
    return { ...opened, section };
  };
  const item = (section: ReturnType<Page['getByRole']>, text: string | RegExp) =>
    section.getByRole('listitem').filter({ hasText: text });

  test('coming up and past in the coach’s time with the client’s beside it; a session added by hand @core', async ({
    page,
  }) => {
    const { section, sessions, attempted } = await open(page);
    const lists = section.getByRole('list');
    const upcoming = lists.first().getByRole('listitem');
    await expect(upcoming).toHaveCount(2);
    await expect(upcoming.first()).toContainText(/Fri,? 18 Dec 11:00–11:50 \(10:00 for Ana Ruiz\)/);
    await expect(upcoming.first().getByRole('link', { name: 'Joining link' })).toHaveAttribute(
      'href',
      'https://meet.example.test/ana',
    );
    // A Calendly booking changes in Calendly: no Move or Cancel here.
    await expect(upcoming.last()).toContainText('Booked in Calendly');
    await expect(upcoming.last().getByRole('button', { name: 'Move' })).toHaveCount(0);
    await expect(upcoming.last().getByRole('button', { name: 'Cancel session' })).toHaveCount(0);
    // Past: latest first, five shown, the superseded booking never.
    const past = lists.nth(1).getByRole('listitem');
    await expect(past).toHaveCount(5);
    await expect(past.first()).toContainText('Not marked as completed');
    await expect(past.nth(1)).toContainText('Completed');
    await expect(past.nth(1)).toContainText('Knee better.');
    await expect(past.nth(2)).toContainText('Cancelled');
    await section.getByRole('button', { name: 'Show 1 earlier session' }).click();
    await expect(past).toHaveCount(6);

    await section.getByRole('button', { name: 'Add a session' }).click();
    const form = section.getByRole('form', { name: 'Add a session' });
    await expect(form.getByLabel('Date')).toBeFocused();
    await form.getByLabel('Date').fill('2026-12-21');
    await form.getByLabel('Start').fill('09:30');
    await form.getByLabel('Length in minutes').fill('60');
    await form.getByLabel('Joining link (optional)').fill(' https://meet.example.test/new ');
    await expect(form.getByLabel('Start')).toHaveAccessibleDescription(
      'Your time (Europe/Madrid). That’s 08:30 for Ana Ruiz.',
    );
    await noSeriousAxeViolations(page);
    await form.getByRole('button', { name: 'Add session' }).click();
    await expect(section.getByRole('status')).toHaveText('Session added.');
    await expect(section.getByRole('button', { name: 'Add a session' })).toBeFocused();
    await expect(upcoming).toHaveCount(3);
    await expect(upcoming.nth(1)).toContainText(/Mon,? 21 Dec 09:30–10:30 \(08:30 for Ana Ruiz\)/);
    expect(sessions.added).toEqual([
      {
        coach_id: COACH_ID,
        client_id: ANA,
        client_generated_id: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
        starts_at: '2026-12-21T08:30:00.000Z',
        ends_at: '2026-12-21T09:30:00.000Z',
        meeting_url: 'https://meet.example.test/new',
      },
    ]);
    expect(attempted).toEqual([]);
    await noSeriousAxeViolations(page);
  });

  test('moved, cancelled after asking, and one that happened marked completed', async ({ page }) => {
    const { section, sessions } = await open(page);
    const next = item(section, /Fri,? 18 Dec/);
    await next.getByRole('button', { name: 'Move' }).click();
    const form = section.getByRole('form', { name: 'Move this session' });
    await expect(form.getByLabel('Date')).toHaveValue('2026-12-18');
    await expect(form.getByLabel('Start')).toHaveValue('11:00');
    await expect(form.getByLabel('Length in minutes')).toHaveValue('50');
    await expect(form.getByLabel('Joining link (optional)')).toHaveValue('https://meet.example.test/ana');
    await form.getByLabel('Start').fill('12:00');
    await form.getByRole('button', { name: 'Save new time' }).click();
    await expect(section.getByRole('status')).toHaveText('Session moved.');
    expect(sessions.changed).toEqual([
      {
        id: 's-up',
        values: {
          starts_at: '2026-12-18T11:00:00.000Z',
          ends_at: '2026-12-18T11:50:00.000Z',
          meeting_url: 'https://meet.example.test/ana',
        },
      },
    ]);
    const moved = item(section, /Fri,? 18 Dec 12:00–12:50/);
    await expect(moved.getByRole('button', { name: 'Move' })).toBeFocused();

    // Cancelling asks first; keeping it puts focus back.
    await moved.getByRole('button', { name: 'Cancel session' }).click();
    await expect(moved.getByRole('group', { name: 'Cancel this session?' })).toBeVisible();
    await expect(moved.getByRole('button', { name: 'Keep it' })).toBeFocused();
    await moved.getByRole('button', { name: 'Keep it' }).click();
    await expect(moved.getByRole('button', { name: 'Cancel session' })).toBeFocused();
    await moved.getByRole('button', { name: 'Cancel session' }).click();
    await moved.getByRole('button', { name: 'Cancel it' }).click();
    await expect(section.getByRole('status')).toHaveText('Session cancelled.');
    // Still in its place, so focus stays with it (its Cancel button gone).
    await expect(item(section, /Fri,? 18 Dec/).getByRole('button', { name: 'Add note' })).toBeFocused();
    expect(sessions.changed.at(-1)).toEqual({ id: 's-up', values: { status: 'cancelled' } });
    // Still coming up, in its place, marked: nothing left to change but its note.
    const upcoming = section.getByRole('list').first().getByRole('listitem');
    await expect(upcoming).toHaveCount(2);
    await expect(upcoming.first()).toContainText('Cancelled');
    await expect(upcoming.first().getByRole('button', { name: 'Move' })).toHaveCount(0);
    await expect(upcoming.first().getByRole('link', { name: 'Joining link' })).toHaveCount(0);

    await item(section, 'Not marked as completed').getByRole('button', { name: 'Mark completed' }).click();
    await expect(section.getByRole('status')).toHaveText('Marked completed.');
    // Still first in Past: focus goes to its note button (Mark completed is gone).
    await expect(
      section
        .getByRole('list')
        .nth(1)
        .getByRole('listitem')
        .first()
        .getByRole('button', { name: 'Add note' }),
    ).toBeFocused();
    expect(sessions.changed.at(-1)).toEqual({ id: 's-mark', values: { status: 'completed' } });
    await expect(section.getByText('Not marked as completed')).toHaveCount(0);
  });

  test('a private note on a session: added, changed, then deleted by saving it empty', async ({ page }) => {
    const { section, sessions } = await open(page);
    const marked = item(section, 'Not marked as completed');
    await marked.getByRole('button', { name: 'Add note' }).click();
    const input = marked.getByLabel('Private note on this session');
    await expect(input).toBeFocused();
    await input.fill('  Talked about sleep.  ');
    await marked.getByRole('button', { name: 'Save note' }).click();
    await expect(section.getByRole('status')).toHaveText('Note saved.');
    await expect(marked).toContainText('Talked about sleep.');
    await expect(marked.getByRole('button', { name: 'Edit note' })).toBeFocused();
    // No note yet: the change matches nothing, so it is added.
    expect(sessions.noteWrites).toEqual([
      { method: 'PATCH', session: 's-mark', body: { body: 'Talked about sleep.' } },
      {
        method: 'POST',
        session: 's-mark',
        body: { session_id: 's-mark', coach_id: COACH_ID, client_id: ANA, body: 'Talked about sleep.' },
      },
    ]);
    // The same words said again are announced again (a new node in the live region).
    const said = await section.getByRole('status').locator('span').elementHandle();
    await marked.getByRole('button', { name: 'Edit note' }).click();
    await input.fill('Talked about sleep and work.');
    await marked.getByRole('button', { name: 'Save note' }).click();
    await expect(marked).toContainText('Talked about sleep and work.');
    await expect(section.getByRole('status')).toHaveText('Note saved.');
    // Polled: the note shows at once (optimistic), the announcement once the save returns.
    await expect.poll(() => said.evaluate((e) => e.isConnected)).toBe(false);
    expect(sessions.noteWrites.at(-1)).toEqual({
      method: 'PATCH',
      session: 's-mark',
      body: { body: 'Talked about sleep and work.' },
    });
    await marked.getByRole('button', { name: 'Edit note' }).click();
    await input.fill('   ');
    await marked.getByRole('button', { name: 'Delete note' }).click();
    await expect(section.getByRole('status')).toHaveText('Note deleted.');
    expect(sessions.noteWrites.at(-1)).toEqual({ method: 'DELETE', session: 's-mark' });
    await expect(marked.getByRole('button', { name: 'Add note' })).toBeVisible();
  });

  test('checked before saving; a refused add says so and keeps the draft; sent again it lands once', async ({
    page,
  }) => {
    const { section, sessions } = await open(page, ANA, { sessionAdds: [403, 'lost'] });
    await section.getByRole('button', { name: 'Add a session' }).click();
    const form = section.getByRole('form', { name: 'Add a session' });
    await form.getByLabel('Length in minutes').fill('3');
    await form.getByLabel('Joining link (optional)').fill('http://meet.example.test/x');
    await form.getByRole('button', { name: 'Add session' }).click();
    await expect(form.getByText('Between 5 and 480 minutes.')).toBeVisible();
    await expect(form.getByText('Use a link that starts with https:// and has no spaces.')).toBeVisible();
    await expect(form.getByLabel('Length in minutes')).toBeFocused();
    expect(sessions.added).toEqual([]);
    await form.getByLabel('Length in minutes').fill('45');
    await form.getByLabel('Joining link (optional)').fill('');
    await form.getByRole('button', { name: 'Add session' }).click();
    await expect(form.getByRole('alert').filter({ hasText: /\S/ })).toHaveText(
      'Couldn’t save this: coaching may have changed. The list shows what’s saved.',
    );
    await expect(form.getByLabel('Length in minutes')).toHaveValue('45');
    // The second try commits but its answer is lost; the third is the same write, so it lands once.
    await form.getByRole('button', { name: 'Add session' }).click();
    await expect(form.getByRole('alert').filter({ hasText: /\S/ })).toHaveText(
      'Couldn’t save. Check the connection and try again.',
    );
    await form.getByRole('button', { name: 'Add session' }).click();
    await expect(section.getByRole('status')).toHaveText('Session added.');
    expect(new Set(sessions.added.map((a) => a.client_generated_id)).size).toBe(1);
    expect(sessions.rows.filter((r) => r.starts_at === '2026-12-17T09:00:00.000Z')).toHaveLength(1);
  });

  test('a change the database refuses says so', async ({ page }) => {
    const { section } = await open(page, ANA, { sessionChange: 'rule' });
    const marked = item(section, 'Not marked as completed');
    await marked.getByRole('button', { name: 'Mark completed' }).click();
    await expect(marked.getByRole('alert')).toHaveText(
      'That change isn’t possible for this session any more. The list now shows it as it is.',
    );
  });

  test('an ended link: read-only, notes shown, nothing to change', async ({ page }) => {
    const { section } = await open(page, LEO);
    await expect(section.getByText('Coaching has ended, so these are read-only.')).toBeVisible();
    await expect(section.getByRole('button')).toHaveCount(0);
    // Nothing can be booked any more, so no empty "Coming up".
    await expect(section.getByRole('heading', { name: 'Coming up' })).toHaveCount(0);
    await expect(section.getByRole('listitem')).toContainText('Last one.');
  });

  test('moved with only its length changed: the start stays exactly as it was', async ({ page }) => {
    const { section, sessions } = await open(page);
    await item(section, /Fri,? 18 Dec/)
      .getByRole('button', { name: 'Move' })
      .click();
    const form = section.getByRole('form', { name: 'Move this session' });
    await form.getByLabel('Length in minutes').fill('60');
    await form.getByRole('button', { name: 'Save new time' }).click();
    await expect(section.getByRole('status')).toHaveText('Session moved.');
    expect(sessions.changed).toEqual([
      {
        id: 's-up',
        values: {
          starts_at: '2026-12-18T10:00:00.000Z',
          ends_at: '2026-12-18T11:00:00.000Z',
          meeting_url: 'https://meet.example.test/ana',
        },
      },
    ]);
  });

  test('an add whose answer was lost, then changed and saved again, changes that session', async ({
    page,
  }) => {
    const { section, sessions } = await open(page, ANA, { sessionAdds: ['lost'] });
    await section.getByRole('button', { name: 'Add a session' }).click();
    const form = section.getByRole('form', { name: 'Add a session' });
    await form.getByRole('button', { name: 'Add session' }).click();
    await expect(form.getByRole('alert').filter({ hasText: /\S/ })).toHaveText(
      'Couldn’t save. Check the connection and try again.',
    );
    await form.getByLabel('Start').fill('11:00');
    await form.getByRole('button', { name: 'Add session' }).click();
    await expect(section.getByRole('status')).toHaveText('Session added.');
    const ids = new Set(sessions.added.map((a) => a.client_generated_id));
    expect(ids.size).toBe(1);
    const [id] = [...ids];
    expect(sessions.rows.filter((r) => r.id === id)).toMatchObject([
      { starts_at: '2026-12-17T10:00:00.000Z', ends_at: '2026-12-17T10:50:00.000Z' },
    ]);
    expect(sessions.changed).toEqual([
      {
        id,
        values: {
          starts_at: '2026-12-17T10:00:00.000Z',
          ends_at: '2026-12-17T10:50:00.000Z',
          meeting_url: null,
        },
      },
    ]);
  });

  test('a cancel that matches nothing says so and changes nothing', async ({ page }) => {
    const { section, sessions } = await open(page, ANA, { sessionChange: 'refused' });
    const next = item(section, /Fri,? 18 Dec/);
    await next.getByRole('button', { name: 'Cancel session' }).click();
    await next.getByRole('button', { name: 'Cancel it' }).click();
    await expect(next.getByRole('alert')).toHaveText(
      'Couldn’t save this: coaching may have changed. The list shows what’s saved.',
    );
    await expect(section.getByRole('status')).toHaveText('');
    expect(sessions.changed).toEqual([{ id: 's-up', values: { status: 'cancelled' } }]);
  });

  test('a note the database refuses says so, and so does a delete that matches nothing', async ({ page }) => {
    const { section } = await open(page, ANA, { sessionNotesRefused: true });
    // The one completed with a note (second in Past); its text gives way to the form once opened.
    const done = section.getByRole('list').nth(1).getByRole('listitem').nth(1);
    await expect(done).toContainText('Knee better.');
    await done.getByRole('button', { name: 'Edit note' }).click();
    await done.getByLabel('Private note on this session').fill('Knee much better.');
    await done.getByRole('button', { name: 'Save note' }).click();
    await expect(done.getByRole('alert')).toHaveText(
      'Couldn’t save this: coaching may have changed. The list shows what’s saved.',
    );
    await done.getByLabel('Private note on this session').fill('');
    await done.getByRole('button', { name: 'Delete note' }).click();
    await expect(done.getByRole('alert')).toHaveText(
      'Couldn’t save this: coaching may have changed. The list shows what’s saved.',
    );
    await expect(section.getByRole('status')).toHaveText('');
  });

  test('ending coaching here refreshes the sessions it cancelled', async ({ page }) => {
    const { section, sessions } = await open(page);
    // As the database's trigger does: ending cancels the sessions still to come.
    await page.route(`${BACKEND}/rest/v1/rpc/set_client_status`, async (route) => {
      for (const r of sessions.rows)
        if (r.client_id === ANA && r.status === 'scheduled' && Date.parse(r.starts_at) > SESSION_NOW)
          r.status = 'cancelled';
      await route.fulfill({ status: 204 });
    });
    const manage = page.getByRole('region', { name: 'Coaching' });
    await manage.getByRole('button', { name: 'End coaching' }).click();
    await manage.getByRole('button', { name: 'End coaching' }).click();
    const upcoming = section.getByRole('list').first().getByRole('listitem');
    await expect(upcoming.first()).toContainText('Cancelled');
    await expect(upcoming.last()).toContainText('Cancelled');
    await expect(section.getByRole('link', { name: 'Joining link' })).toHaveCount(0);
  });

  test('a note being written stays open when its session ends; the lists catch up after', async ({
    page,
  }) => {
    // Five minutes before the end of Friday's session (10:00–10:50 UTC).
    await page.clock.install({ time: new Date('2026-12-18T10:45:00Z') });
    await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Sessions' });
    const upcoming = section.getByRole('list').first();
    const next = upcoming.getByRole('listitem').first();
    await expect(next).toContainText('Under way');
    await next.getByRole('button', { name: 'Add note' }).click();
    const input = next.getByLabel('Private note on this session');
    await input.fill('Good energy today.');
    await page.clock.fastForward('06:00');
    await expect(input).toHaveValue('Good energy today.');
    await expect(input).toBeFocused();
    await next.getByRole('button', { name: 'Save note' }).click();
    await expect(section.getByRole('status')).toHaveText('Note saved.');
    // Over now: it has gone to Past, not marked as completed, with its note.
    const past = section.getByRole('list').nth(1).getByRole('listitem').first();
    await expect(past).toContainText('Not marked as completed');
    await expect(past).toContainText('Good energy today.');
    await expect(upcoming.getByRole('listitem')).toHaveCount(1);
  });

  test('in Spanish, with dark mode and the form open, nothing for axe', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await page.clock.setFixedTime(SESSION_NOW);
    await openDetail(page, `/coach/clients/${ANA}`);
    const section = page.getByRole('region', { name: 'Sesiones' });
    await expect(section.getByText('vie, 18 dic 11:00–11:50 (10:00 para Ana Ruiz)')).toBeVisible();
    await section.getByRole('button', { name: 'Añadir una sesión' }).click();
    await expect(section.getByRole('form', { name: 'Añadir una sesión' })).toBeVisible();
    await noSeriousAxeViolations(page);
  });
});

test.describe('client detail: each part has its own address', () => {
  // docs/COACH_ADDRESSES.md: /coach/clients/<id>/<part> opens the page at that part, its heading
  // focused and in view, so a link can take the coach straight there.
  const FIRST = 'practice';
  const PARTS: [string, string][] = [
    ['practice', 'section[aria-labelledby="heat-title"]'],
    ['feelings', 'section[aria-labelledby="mood-title"]'],
    ['completion', 'section[aria-labelledby="rates-title"]'],
    ['points', '.client-points'],
    ['sent', '.client-feed'],
    ['health', '.client-health'],
    ['sessions', '.client-sessions'],
    ['messages', '.client-messages'],
    ['notes', '.client-notes'],
    ['manage', '.client-manage'],
  ];

  test('each part opens with its heading focused and in view', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    await openDetail(page, `/coach/clients/${ANA}/${FIRST}`);
    for (const [part, selector] of PARTS) {
      if (part !== FIRST) await page.goto(`/coach/clients/${ANA}/${part}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz' })).toBeVisible();
      const heading = page.locator(selector).getByRole('heading', { level: 2 }).first();
      await expect(heading, part).toBeFocused();
      await expect(heading, part).toBeInViewport();
    }
  });

  test('the page itself still opens at the top, and an unknown part is a calm dead end', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Ana Ruiz' })).toBeFocused();
    await page.goto(`/coach/clients/${ANA}/nowhere`);
    await expect(page.getByRole('heading', { level: 1, name: 'This page has wandered off.' })).toBeVisible();
  });

  test('an unknown address in the coach area leads back to the clients, focus on its heading', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${ANA}`);
    for (const path of [`/coach/clients/${ANA}/nowhere`, '/coach/nowhere']) {
      await page.goto(path);
      const heading = page.getByRole('heading', { level: 1, name: 'This page has wandered off.' });
      await expect(heading, path).toBeFocused();
      await expect(page.getByRole('link', { name: 'Back to today' }), path).toHaveCount(0);
    }
    await page.getByRole('link', { name: 'Back to your clients' }).click();
    await expect(page).toHaveURL(/\/coach$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeFocused();
  });

  test('without health-data consent, an address for a hidden part opens the page as usual', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${MEI}/feelings`);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(page.locator('section[aria-labelledby="mood-title"]')).toHaveCount(0);
    // Still so once the wait for the part is over: nothing moved, nothing took focus.
    await page.waitForTimeout(4500);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  /** The heading is wholly in view and not under the coach bar (which wraps to two rows on a phone). */
  async function clearOfBar(page: Page, selector: string) {
    const heading = page.locator(selector).getByRole('heading', { level: 2 }).first();
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 1 });
    const [top, bar] = await Promise.all([
      heading.evaluate((el) => el.getBoundingClientRect().top),
      page.locator('.coach-bar').evaluate((el) => el.getBoundingClientRect().bottom),
    ]);
    expect(top).toBeGreaterThanOrEqual(bar);
  }

  test('a part in the side column stays in view while the parts above it load late', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    await openDetail(page);
    // Health and sessions (above the notes) arrive a second after the page has jumped.
    for (const table of ['screenings', 'sessions', 'coach_notes']) {
      await page.route(`${BACKEND}/rest/v1/${table}*`, async (route) => {
        await new Promise((r) => setTimeout(r, 1200));
        await route.fallback();
      });
    }
    await page.goto(`/coach/clients/${ANA}/notes`);
    await expect(page.locator('.client-notes h2')).toBeFocused();
    await page.waitForTimeout(2000);
    await clearOfBar(page, '.client-notes');
  });

  test('on a phone the part opens below the coach bar, not under it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDetail(page);
    const parts: [string, string][] = [
      ['sessions', '.client-sessions'],
      ['points', '.client-points'],
      ['completion', 'section[aria-labelledby="rates-title"]'],
    ];
    for (const [part, selector] of parts) {
      await page.goto(`/coach/clients/${ANA}/${part}`);
      await clearOfBar(page, selector);
    }
  });

  test('an unknown part asks nothing about the client', async ({ page }) => {
    const { asked } = await openDetail(page);
    const before = asked.length;
    await page.goto(`/coach/clients/${ANA}/nowhere`);
    await expect(page.getByRole('heading', { level: 1, name: 'This page has wandered off.' })).toBeVisible();
    expect(asked.slice(before).filter((url) => url.includes(ANA))).toEqual([]);
  });
});

test.describe('client detail: weekly check-in questions', () => {
  // DECISIONS 2026-12-30: up to three questions the coach asks a client in their weekly reflection,
  // written in the client's language; answers week by week, and in the pre-session brief.
  const week = (n: number) => date(-2 - 7 * n); // Mondays: TODAY is a Wednesday
  const SLEEP: CheckinRow = {
    id: 1,
    client_id: ANA,
    kind: 'scale',
    prompt: 'How well did you sleep this week?',
    low_label: 'Poorly',
    high_label: 'Very well',
  };
  const WAY: CheckinRow = {
    id: 2,
    client_id: ANA,
    kind: 'text',
    prompt: 'What got in the way?',
    low_label: null,
    high_label: null,
  };
  const answer = (q: CheckinRow | null, n: number, over: Record<string, unknown>) => ({
    id: 100 + n * 10 + (q?.id ?? 9),
    client_id: ANA,
    question_id: q?.id ?? null,
    week_start: week(n),
    kind: q?.kind ?? 'scale',
    prompt: q?.prompt ?? 'Energy?',
    low_label: q?.low_label ?? 'Low',
    high_label: q?.high_label ?? 'High',
    scale: null,
    answer: null,
    ...over,
  });
  const ANSWERS = [
    answer(SLEEP, 3, { scale: 2, prompt: 'How did you sleep?' }),
    answer(SLEEP, 2, { scale: 3 }),
    answer(SLEEP, 1, { scale: 5 }),
    answer(WAY, 1, { answer: 'Late nights at work.' }),
    answer(WAY, 2, { answer: 'A cold.' }),
    answer(null, 4, { scale: 1 }),
  ];

  test('answers week by week: a scale as a quiet line, short answers as a list @core', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}/checkin`, {
      checkin: { questions: [SLEEP, WAY], answers: ANSWERS },
    });
    // Its own address (docs/COACH_ADDRESSES.md): the page opens at the part, its heading focused.
    const section = page.getByRole('region', { name: 'Weekly questions' });
    await expect(section.getByRole('heading', { level: 2 })).toBeFocused();
    await expect(section.getByRole('heading', { level: 2 })).toBeInViewport();
    await expect(
      section.getByText(
        'Asked in their weekly reflection, from Friday. They use the app in English, so write your questions in English.',
      ),
    ).toBeVisible();
    const items = section.getByRole('listitem').filter({ has: page.locator('.checkin-q') });
    await expect(items).toHaveCount(3);
    const sleep = items.nth(0);
    await expect(sleep).toContainText(/How well did you sleep this week\? 1\sPoorly to 5\sVery well/);
    await expect(sleep.getByText('Latest: 5 of 5 (Very well). Average 3.3 over 3 weeks.')).toBeVisible();
    await expect(
      sleep.getByRole('img', { name: /^Answers by week: week of .+, 2, week of .+, 3, week of .+, 5$/ }),
    ).toBeVisible();
    const way = items.nth(1);
    // Latest first, each under its week.
    await expect(way.locator('.client-note-body')).toHaveText(['Late nights at work.', 'A cold.']);
    // A removed question keeps its answers, titled by the words they answered.
    await expect(items.nth(2)).toContainText('Energy?');
    await expect(items.nth(2)).toContainText('no longer asked');
    await expect(items.nth(2).getByRole('button')).toHaveCount(0);
    // Below Sessions in the side column, as without consent.
    const side = await page
      .locator('.client-side > section')
      .evaluateAll((els: Element[]): string[] => els.map((e) => e.classList.value));
    expect(side.findIndex((c) => c.includes('client-checkin'))).toBeGreaterThan(
      side.findIndex((c) => c.includes('client-sessions')),
    );
    await noSeriousAxeViolations(page);
  });

  test('adding a question from a suggestion, in the client’s language; changing and removing one', async ({
    page,
  }) => {
    const { checkin } = await openDetail(page, `/coach/clients/${ANA}`, {
      checkin: { questions: [WAY], locale: 'es' },
    });
    const section = page.getByRole('region', { name: 'Weekly questions' });
    await expect(
      section.getByText(/They use the app in Spanish, so write your questions in Spanish\./),
    ).toBeVisible();
    await section.getByRole('button', { name: 'Add a question' }).click();
    const form = section.getByRole('form', { name: 'New question' });
    await expect(form.getByLabel('Question, in Spanish')).toBeFocused();
    await form.getByRole('button', { name: 'Sleep' }).click();
    await expect(form.getByLabel('Question, in Spanish')).toHaveValue('¿Qué tal has dormido esta semana?');
    await expect(form.getByLabel('Word for 1')).toHaveValue('Mal');
    await expect(form.getByLabel('Word for 5')).toHaveValue('Muy bien');
    await noSeriousAxeViolations(page);
    // A scale needs both end words.
    await form.getByLabel('Word for 5').fill(' ');
    await expect(form.getByRole('button', { name: 'Save question' })).toBeDisabled();
    await form.getByLabel('Word for 5').fill('Genial');
    await form.getByRole('button', { name: 'Save question' }).click();
    await expect(form).toHaveCount(0);
    expect(checkin.writes[0]).toMatchObject({
      method: 'POST',
      body: {
        coach_id: COACH_ID,
        client_id: ANA,
        kind: 'scale',
        prompt: '¿Qué tal has dormido esta semana?',
        low_label: 'Mal',
        high_label: 'Genial',
      },
    });
    await expect(section.getByText('¿Qué tal has dormido esta semana?')).toBeVisible();

    // Change the text question into a scale.
    const way = section.getByRole('listitem').filter({ hasText: 'What got in the way?' });
    await way.getByRole('button', { name: 'Change' }).click();
    const edit = section.getByRole('form', { name: 'Change question' });
    await expect(edit.getByText('Answers already given keep the words they answered.')).toBeVisible();
    await edit.getByRole('radio', { name: '1 to 5' }).check();
    await edit.getByLabel('Question, in Spanish').fill('¿Cuánto estrés?');
    await edit.getByLabel('Word for 1').fill('Calma');
    await edit.getByLabel('Word for 5').fill('Mucho');
    await edit.getByRole('button', { name: 'Save question' }).click();
    await expect(edit).toHaveCount(0);
    expect(checkin.writes[1]).toMatchObject({
      method: 'PATCH',
      query: '?id=eq.2',
      body: { kind: 'scale', prompt: '¿Cuánto estrés?', low_label: 'Calma', high_label: 'Mucho' },
    });

    const stress = section.getByRole('listitem').filter({ hasText: '¿Cuánto estrés?' });
    await stress.getByRole('button', { name: 'Remove' }).click();
    await expect(stress.getByRole('button', { name: 'Keep it' })).toBeFocused();
    await stress.getByRole('button', { name: 'Remove question' }).click();
    await expect(section.getByText('¿Cuánto estrés?')).toHaveCount(0);
    await expect(section.getByRole('heading', { level: 2 })).toBeFocused();
    expect(checkin.writes[2]).toMatchObject({ method: 'DELETE', query: '?id=eq.2' });
  });

  test('three questions at most', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}`, {
      checkin: {
        questions: [SLEEP, WAY, { ...WAY, id: 3, prompt: 'Anything else?' }],
      },
    });
    const section = page.getByRole('region', { name: 'Weekly questions' });
    await expect(section.getByText('That’s the most: 3 questions.')).toBeVisible();
    await expect(section.getByRole('button', { name: 'Add a question' })).toHaveCount(0);
  });

  test('an ended link’s questions are read-only; without consent, no answers', async ({ page }) => {
    await openDetail(page, `/coach/clients/${LEO}`, {
      checkin: { questions: [{ ...SLEEP, client_id: LEO }] },
    });
    const section = page.getByRole('region', { name: 'Weekly questions' });
    await expect(section.getByText('Coaching has ended, so these are read-only.')).toBeVisible();
    await expect(section.getByRole('button')).toHaveCount(0);

    await page.goto(`/coach/clients/${MEI}`);
    const mei = page.getByRole('region', { name: 'Weekly questions' });
    await expect(mei.getByRole('button', { name: 'Add a question' })).toBeVisible();
    await expect(mei.getByText('No answers yet.')).toHaveCount(0);
  });

  test('the pre-session brief carries the latest week’s answers, and still fits one page', async ({
    page,
  }) => {
    await openDetail(page, `/coach/clients/${ANA}/brief`, {
      checkin: { questions: [SLEEP, WAY], answers: ANSWERS },
    });
    // The same week as the latest reflection: under its words, one line an answer.
    const week = page.getByRole('region', { name: /^Weekly reflection, week of / });
    await expect(week.getByText('A good week, slept better.')).toBeVisible();
    await expect(week.getByRole('listitem')).toHaveText([
      'How well did you sleep this week? 5 of 5, Very well · 3 the week before',
      'What got in the way? Late nights at work.',
    ]);
    await expect(page.getByRole('region', { name: /^Weekly questions, week of / })).toHaveCount(0);
    await page.emulateMedia({ media: 'print' });
    await expect(week).toBeVisible();
    // On an A4 page (Chrome's default margins: 190 × 277 mm, 718 × 1047 CSS px), in both languages.
    await page.setViewportSize({ width: 718, height: 1047 });
    const tall = () => page.evaluate(() => document.documentElement.scrollHeight);
    expect(await tall()).toBeLessThanOrEqual(1047);
    await page.evaluate(() => {
      localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    });
    await page.reload();
    await expect(page.getByRole('region', { name: /^Reflexión semanal, semana del / })).toContainText(
      // The end words are the question's own, in the client's language.
      '5 de 5, Very well · 3 la semana anterior',
    );
    expect(await tall()).toBeLessThanOrEqual(1047);
  });

  test('in the brief, answers from a week with no reflection have their own part', async ({ page }) => {
    await openDetail(page, `/coach/clients/${ANA}/brief`, {
      checkin: {
        questions: [SLEEP, WAY],
        answers: [...ANSWERS, answer(SLEEP, 0, { scale: 1 })],
      },
    });
    const part = page.getByRole('region', { name: /^Weekly questions, week of / });
    await expect(part.getByRole('listitem')).toHaveText([
      'How well did you sleep this week? 1 of 5, Poorly · 5 the week before',
    ]);
  });

  test('without health-data consent, a line says why no answers show', async ({ page }) => {
    await openDetail(page, `/coach/clients/${MEI}`, {
      checkin: { questions: [{ ...SLEEP, client_id: MEI }] },
    });
    const mei = page.getByRole('region', { name: 'Weekly questions' });
    await expect(mei.getByText('Answers show once they share their health data.')).toBeVisible();
  });
});

test.describe('client detail: messages (DECISIONS 2026-12-30)', () => {
  test('the thread, read once on screen, and a reply sent once', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { messages, attempted } = await openDetail(page, `/coach/clients/${ANA}/messages`);
    const section = page.locator('.client-messages');
    await expect(section.getByRole('heading', { level: 2, name: 'Messages' })).toBeFocused();
    const list = section.getByRole('list', { name: 'Messages with Ana Ruiz' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list.getByRole('listitem').nth(0)).toContainText('Welcome, Ana. Write here any time.');
    await expect(list.getByRole('listitem').nth(1)).toContainText(
      'Thank you! The evening practice is helping.',
    );
    // On screen: Ana's message is marked read, up to the latest of hers shown.
    await expect.poll(() => messages.reads).toEqual([{ other: ANA, up_to: `${date(-1)}T19:30:00Z` }]);

    const box = section.getByRole('textbox', { name: 'Message to Ana Ruiz' });
    await box.fill('  Lovely to hear. Keep going gently.  ');
    await section.getByRole('button', { name: 'Send' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await expect(list.getByRole('listitem').nth(2)).toContainText('Lovely to hear. Keep going gently.');
    await expect(box).toHaveValue('');
    expect(messages.posts).toHaveLength(1);
    expect(messages.posts[0]).toMatchObject({
      client_id: ANA,
      sender: 'coach',
      body: 'Lovely to hear. Keep going gently.',
    });
    expect(messages.posts[0]).not.toHaveProperty('reply_to_voice_note');
    expect(messages.posts[0]).not.toHaveProperty('reply_to_reflection');
    expect(String(messages.posts[0]?.client_generated_id)).toMatch(/^[0-9a-f-]{36}$/);
    expect(attempted).toEqual([]);
    // The times are the client's, as in What they shared; whether Ana read the coach's isn't shown.
    await expect(section.getByText('Times in their time zone (Europe/London)')).toBeVisible();
    await expect(section.getByText('Seen', { exact: true })).toHaveCount(0);
    await expect(section.getByText(/Only you and Ana read these/)).toBeVisible();
    await noSeriousAxeViolations(page);
  });

  test('a send whose answer was lost lands once when tried again', async ({ page }) => {
    const { messages } = await openDetail(page, `/coach/clients/${ANA}/messages`, { messageSaves: ['lost'] });
    const section = page.locator('.client-messages');
    await section.getByRole('textbox', { name: 'Message to Ana Ruiz' }).fill('See you Thursday.');
    await section.getByRole('button', { name: 'Send' }).click();
    await expect(section.getByRole('alert')).toHaveText(
      'That didn’t send. Check your connection and try again.',
    );
    await section.getByRole('button', { name: 'Send' }).click();
    await expect(section.getByRole('alert')).toHaveCount(0);
    await expect(section.getByRole('textbox', { name: 'Message to Ana Ruiz' })).toHaveValue('');
    // The same write id both times; the second was a duplicate, which means sent.
    expect(messages.posts).toHaveLength(2);
    expect(messages.posts[1]?.client_generated_id).toBe(messages.posts[0]?.client_generated_id);
    expect(messages.rows.filter((r) => r.body === 'See you Thursday.')).toHaveLength(1);
  });

  test('a voice note or a reflection is answered from the feed', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { messages } = await openDetail(page, `/coach/clients/${ANA}`);
    const feed = page.locator('.client-feed');
    await feed.getByRole('button', { name: 'Reply to this voice note' }).first().click();
    const section = page.locator('.client-messages');
    const box = section.getByRole('textbox', { name: 'Message to Ana Ruiz' });
    await expect(box).toBeFocused();
    // The note is named: its kind and when, in Ana's zone (Europe/London).
    const when = new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/London',
    }).format(new Date(`${TODAY}T08:06:00Z`));
    await expect(section.getByText(`Replying to their voice note, ${when}`)).toBeVisible();
    await expect(box).toHaveAccessibleDescription(`Replying to their voice note, ${when}`);
    // The label sits right over the box, below what it answers.
    const chip = await section.getByText(`Replying to their voice note, ${when}`).boundingBox();
    const label = await section.getByText('Message to Ana Ruiz', { exact: true }).boundingBox();
    expect(chip && label && chip.y < label.y).toBe(true);
    await box.fill('Your voice sounded calmer today.');
    await section.getByRole('button', { name: 'Send' }).click();
    await expect.poll(() => messages.posts.length).toBe(1);
    expect(messages.posts[0]).toMatchObject({ reply_to_voice_note: 71, client_id: ANA });
    await expect(section.getByText(/^Replying to their voice note/)).toHaveCount(0);
    await expect(section.getByText(/^About their (voice|recorded) note/)).toBeVisible();

    // A reflection, then put aside: the message goes as a plain one.
    await feed.getByRole('button', { name: 'Reply to this reflection' }).click();
    await expect(section.getByText('Replying to their weekly reflection')).toBeVisible();
    await section.getByRole('button', { name: 'Not a reply' }).click();
    await expect(section.getByText('Replying to their weekly reflection')).toHaveCount(0);
    await expect(box).toBeFocused();
    await feed.getByRole('button', { name: 'Reply to this reflection' }).click();
    await box.fill('A good week indeed.');
    await section.getByRole('button', { name: 'Send' }).click();
    await expect.poll(() => messages.posts.length).toBe(2);
    expect(messages.posts[1]).toMatchObject({ reply_to_reflection: 5 });
    expect(messages.posts[1]).not.toHaveProperty('reply_to_voice_note');
  });

  test('an ended link: the thread is read-only, with nothing to reply from', async ({ page }) => {
    const { messages } = await openDetail(page, `/coach/clients/${LEO}/messages`);
    const section = page.locator('.client-messages');
    await expect(section.getByRole('heading', { level: 2, name: 'Messages' })).toBeFocused();
    await expect(section.getByText('Coaching with Leo has ended, so these are read-only.')).toBeVisible();
    await expect(section.getByText('No messages yet.')).toBeVisible();
    await expect(section.getByRole('textbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Reply to this/ })).toHaveCount(0);
    expect(messages.reads).toEqual([]);
  });
});
