/* global __ENV */
// Load test (brief §19.2 layer 10, heavy lane): k6 against local Supabase, as the app talks to it
// (PostgREST with a signed session per person). Three scenarios:
// - clients: 500 clients arriving evenly over LOAD_MINUTES (default 10), each opening Today
//   (profile, today's practices, live programmes), ticking a practice, then giving a feeling and a
//   note;
// - roster: 50 refreshes of a coach's roster (ten coaches with 50 clients each), over the same time;
// - spike: 200 ticks within 10 seconds, in ten bursts of 20 at once, each tick sent twice at once
//   (a double tap or a replay): 40 requests in flight together, every second.
// Each tick must resolve to one stored row that is that write (a second copy finds the same row),
// and each client reads another client's practices, profile, ticks and feelings, under their own
// coach and another, which must all come back empty (RLS violations); so must another coach's rows
// in a roster. Thresholds come from quality/thresholds.json, for every request and for each
// scenario's own (the roster has a looser guard: DECISIONS 2026-12-22). Needs load/fixture.sql
// applied, and SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET and LOAD_DAY (today in
// Europe/London, YYYY-MM-DD).
import crypto from 'k6/crypto';
import encoding from 'k6/encoding';
import exec from 'k6/execution';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const limits = JSON.parse(open('../quality/thresholds.json')).load;
const API = (__ENV.SUPABASE_URL || 'http://127.0.0.1:54321').replace(/\/+$/, '');
const ANON = __ENV.SUPABASE_ANON_KEY;
const SECRET = __ENV.SUPABASE_JWT_SECRET;
const DAY = __ENV.LOAD_DAY;
const MINUTES = Number(__ENV.LOAD_MINUTES || 10);
const CLIENTS = 500;

const SPIKE = 200;
const PER_COACH = 50;
// The roster's own guard while it reads each client's four weeks one by one (~0.4 s for 50 clients
// with history, alone): a regression past this fails the run; the brief's limit still holds for
// every request together.
const ROSTER_P95_MS = 1000;

const duplicates = new Counter('duplicates');
const rlsViolations = new Counter('rls_violations');
// Clients and spike ticks that finished every step: an arrival-rate scenario can start one more
// iteration at its boundary (which does nothing), and an iteration that stops early isn't counted.
const clientsDone = new Counter('clients_done');
const spikeDone = new Counter('spike_ticks_done');

export const options = {
  scenarios: {
    clients: {
      executor: 'constant-arrival-rate',
      exec: 'client',
      rate: CLIENTS,
      timeUnit: `${MINUTES}m`,
      // A little past the last arrival, so all 500 start; a later one returns at once.
      duration: `${MINUTES * 60 + 5}s`,
      preAllocatedVUs: 40,
      maxVUs: 100,
    },
    roster: {
      executor: 'constant-arrival-rate',
      exec: 'roster',
      rate: 50,
      timeUnit: `${MINUTES}m`,
      duration: `${MINUTES}m`,
      preAllocatedVUs: 2,
      maxVUs: 10,
    },
    spike: {
      executor: 'per-vu-iterations',
      exec: 'spike',
      vus: SPIKE,
      iterations: 1,
      maxDuration: '20s',
      startTime: `${Math.max(1, Math.floor(MINUTES / 2))}m`,
    },
  },
  thresholds: {
    'http_req_duration{kind:app}': [`p(95)<${limits.p95Ms}`],
    'http_req_duration{kind:app,scenario:clients}': [`p(95)<${limits.p95Ms}`],
    'http_req_duration{kind:app,scenario:spike}': [`p(95)<${limits.p95Ms}`],
    'http_req_duration{kind:app,scenario:roster}': [`p(95)<${ROSTER_P95_MS}`],
    'http_req_failed{kind:app}': [`rate<${limits.maxErrorRate}`],
    'http_req_failed{kind:app,scenario:clients}': [`rate<${limits.maxErrorRate}`],
    'http_req_failed{kind:app,scenario:roster}': [`rate<${limits.maxErrorRate}`],
    'http_req_failed{kind:app,scenario:spike}': [`rate<${limits.maxErrorRate}`],
    duplicates: [`count<=${limits.maxDuplicates}`],
    rls_violations: [`count<=${limits.maxRlsViolations}`],
    checks: ['rate==1'],
    // Every client and every spike tick ran (so the thresholds above weren't met by doing nothing).
    clients_done: [`count==${CLIENTS}`],
    spike_ticks_done: [`count==${SPIKE}`],
    dropped_iterations: ['count==0'],
  },
};

export function setup() {
  if (!ANON || !SECRET || !/^\d{4}-\d{2}-\d{2}$/.test(DAY || '')) {
    exec.test.abort('set SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET and LOAD_DAY');
  }
}

const id = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const coachOf = (k) => `aaaaaaaa-0000-4000-9000-${String(k).padStart(12, '0')}`;
const b64 = (s) => encoding.b64encode(s, 'rawurl');

/** A session for `sub`, signed with the local JWT secret, as GoTrue would sign it. */
function token(sub, aal) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(
    JSON.stringify({ sub, aal, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 }),
  );
  return `${head}.${body}.${crypto.hmac('sha256', SECRET, `${head}.${body}`, 'base64rawurl')}`;
}

function headers(jwt, extra = {}) {
  return { apikey: ANON, authorization: `Bearer ${jwt}`, 'content-type': 'application/json', ...extra };
}

// Each request is tagged with its endpoint (step), so a slow one shows by name.
const tags = (path, kind) => ({ kind, step: path.split('?')[0] });
const get = (jwt, path, kind = 'app') =>
  http.get(`${API}/rest/v1/${path}`, { headers: headers(jwt), tags: tags(path, kind) });
const post = (jwt, path, body, kind = 'app', extra = {}) =>
  http.post(`${API}/rest/v1/${path}`, JSON.stringify(body), {
    headers: headers(jwt, extra),
    tags: tags(path, kind),
  });

function uuid() {
  const b = new Uint8Array(crypto.randomBytes(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function tick(jwt, item, writeId) {
  return post(jwt, 'rpc/record_completion', {
    item,
    local_date: DAY,
    tz: 'Europe/London',
    status: 'done',
    completed_at: new Date().toISOString(),
    client_generated_id: writeId,
  });
}

const body = (res) => {
  try {
    return res.status === 200 ? res.json() : null;
  } catch {
    return null;
  }
};

/**
 * The stored tick for this practice and day: exactly one row, and it is the write that was sent
 * (`answers` are record_completion's replies, each naming the row it stored or found). More than
 * one row, a row from another write, or an answer naming another row counts as a duplicate; a
 * request that failed shows as a failed request and a failed check instead.
 */
function storedTick(jwt, item, writeId, answers) {
  const rows =
    body(
      get(
        jwt,
        `completions?select=id,client_generated_id&programme_item_id=eq.${item}&scheduled_for=eq.${DAY}`,
      ),
    ) ?? [];
  const row = rows.length === 1 ? rows[0] : null;
  const wrong =
    rows.length > 1 ||
    (row !== null && row.client_generated_id !== writeId) ||
    answers.some((a) => a !== null && row !== null && (a.id !== row.id || a.client_generated_id !== writeId));
  if (wrong) duplicates.add(1);
  const same = !wrong && row !== null && answers.every((a) => a !== null);
  check(null, { 'the tick is stored once, as that write': () => same });
  return row;
}

/** Another client's practices, profile, ticks and feelings: each answers, and nothing comes back. */
function probe(jwt, other) {
  const answers = [
    post(jwt, 'rpc/todays_items', { client: other, local_date: DAY }, 'probe'),
    get(jwt, `profiles?select=id&id=eq.${other}`, 'probe'),
    get(jwt, `completions?select=id&client_id=eq.${other}&limit=1`, 'probe'),
    get(jwt, `feedback?select=id&client_id=eq.${other}&limit=1`, 'probe'),
  ].map(body);
  if (answers.some((a) => a !== null && a.length > 0)) rlsViolations.add(1);
  check(null, {
    "another client's rows answer empty": () => answers.every((a) => a !== null && a.length === 0),
  });
}

export function client() {
  const n = exec.scenario.iterationInTest + 1;
  if (n > CLIENTS) return;
  const me = id(n);
  const jwt = token(me, 'aal1');
  // Open Today.
  const profile = get(jwt, `profiles?select=full_name,timezone&id=eq.${me}`);
  const items = post(jwt, 'rpc/todays_items', { client: me, local_date: DAY });
  const programmes = get(jwt, `programmes?select=starts_on,ends_on&client_id=eq.${me}&status=eq.active`);
  const list = items.status === 200 ? items.json() : [];
  check(null, {
    'Today loads': () => profile.status === 200 && items.status === 200 && programmes.status === 200,
    'three practices today': () => list.length === 3,
  });
  if (list.length === 0) return;
  // Tick the first practice, then give a feeling and a note.
  const item = list[0].item_id;
  const writeId = uuid();
  const ticked = tick(jwt, item, writeId);
  check(ticked, { 'tick lands': (r) => r.status === 200 });
  const row = storedTick(jwt, item, writeId, [body(ticked)]);
  if (row === null) return;
  const feedback = post(
    jwt,
    'feedback',
    {
      completion_id: row.id,
      client_id: me,
      mood: 4,
      note: 'Load test note',
      client_generated_id: uuid(),
    },
    'app',
    { prefer: 'return=minimal' },
  );
  check(feedback, { 'feeling and note land': (r) => r.status === 201 });
  // One client under the same coach (the next one) and one under another (50 on).
  probe(jwt, id((n % CLIENTS) + 1));
  probe(jwt, id(((n + PER_COACH - 1) % CLIENTS) + 1));
  clientsDone.add(1);
}

export function roster() {
  const coach = coachOf((exec.scenario.iterationInTest % (CLIENTS / PER_COACH)) + 1);
  const rows = body(get(token(coach, 'aal2'), 'coach_client_summary?select=*')) ?? [];
  const others = rows.filter((r) => r.coach_id !== coach).length;
  if (others > 0) rlsViolations.add(others);
  check(null, {
    'roster loads with every client, and only theirs': () => rows.length === PER_COACH && others === 0,
  });
}

export function spike() {
  // The second practice of clients 1–200, sent twice at once with one write id (a replay), in ten
  // bursts of 20 a second apart.
  const n = exec.scenario.iterationInTest + 1;
  if (n > SPIKE) return;
  sleep((n - 1) % 10);
  const me = id(n);
  const jwt = token(me, 'aal1');
  const item = `aaaaaaaa-3333-4200-8000-${String(n).padStart(12, '0')}`;
  const writeId = uuid();
  const payload = JSON.stringify({
    item,
    local_date: DAY,
    tz: 'Europe/London',
    status: 'done',
    completed_at: new Date().toISOString(),
    client_generated_id: writeId,
  });
  const req = {
    method: 'POST',
    url: `${API}/rest/v1/rpc/record_completion`,
    body: payload,
    params: { headers: headers(jwt), tags: { kind: 'app', step: 'spike tick' } },
  };
  const [a, b] = http.batch([req, req]);
  check(null, { 'both copies of a spike tick answer 200': () => a.status === 200 && b.status === 200 });
  if (storedTick(jwt, item, writeId, [body(a), body(b)]) !== null) spikeDone.add(1);
}

// Every scenario names its function; the default export is what a bare `k6 run` with no scenarios
// would run, and what test-integrity counts as this load test.
export default function () {
  client();
}
