// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../headers';
import { FUNCTIONS } from './functions';
import { smoke, waitForShell, type SmokeOptions } from './smoke';

const SB = 'https://abcdefghijklmnop.supabase.co';
const APP = 'https://app.example.test';
const SHELL = '<!doctype html><meta name="gr-headers" content="abc">';

interface World {
  shell: string;
  csp: string;
  signups: boolean;
  phone: boolean;
  /** Rows anon gets back (200), a status to answer with instead, or (absent) refused for want of a grant. */
  rows: Record<string, unknown[] | number>;
  status: Record<string, number>;
}

function healthy(): World {
  return {
    shell: SHELL,
    csp: contentSecurityPolicy({ supabaseUrl: SB }),
    signups: false,
    phone: false,
    rows: {},
    status: Object.fromEntries(FUNCTIONS.map((f) => [f.name, f.probe.status])),
  };
}

function fakeFetch(w: World): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const respond = (body: string, status = 200, headers: Record<string, string> = {}) =>
      Promise.resolve(new Response(body, { status, headers }));
    if (url.origin === APP) {
      if (url.pathname === '/today') {
        return respond(w.shell, 200, { 'content-security-policy': w.csp, 'x-frame-options': 'DENY' });
      }
      if (url.pathname === '/sw.js') return respond('', 200, { 'cache-control': 'no-cache' });
      if (url.pathname.startsWith('/assets/')) {
        return respond('', 200, { 'cache-control': 'public, max-age=31536000, immutable' });
      }
      return respond('', 404);
    }
    if (url.pathname === '/auth/v1/settings') {
      return respond(
        JSON.stringify({
          disable_signup: !w.signups,
          external: { email: true, phone: w.phone, anonymous_users: false },
        }),
      );
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.slice('/rest/v1/'.length);
      const rows = w.rows[table];
      if (typeof rows === 'number') return respond('{"code":"PGRST205"}', rows);
      // As hosted Supabase answers today: anon has no grant.
      if (!rows) return respond('{"code":"42501","message":"permission denied"}', 401);
      return respond(JSON.stringify(rows));
    }
    if (url.pathname.startsWith('/functions/v1/')) {
      const name = url.pathname.slice('/functions/v1/'.length);
      expect(new Headers(init?.headers).get('authorization')).toBeNull();
      return respond('', w.status[name] ?? 404);
    }
    return respond('', 404);
  };
}

const run = (w: World, extra: Partial<SmokeOptions> = {}) =>
  smoke({
    appUrl: `${APP}/`,
    supabaseUrl: SB,
    anonKey: 'anon',
    shell: SHELL,
    asset: 'assets/index-abc.js',
    calendly: true,
    fetch: fakeFetch(w),
    ...extra,
  });

const failed = async (w: World, extra?: Partial<SmokeOptions>) =>
  (await run(w, extra)).filter((c) => !c.ok).map((c) => c.name);

describe('the deploy smoke test', () => {
  it('passes a healthy environment, checking every function', async () => {
    const checks = await run(healthy());
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    for (const f of FUNCTIONS)
      expect(checks.map((c) => c.name)).toContain(`function ${f.name}: deployed, refuses a stranger`);
  });

  it('fails an old shell, or a policy naming another project', async () => {
    expect(await failed({ ...healthy(), shell: '<!doctype html>old' })).toEqual([
      'app: the shell served is the one just built',
    ]);
    const staging = contentSecurityPolicy({ supabaseUrl: 'https://qrstuvwxyzabcdef.supabase.co' });
    expect(await failed({ ...healthy(), csp: staging })).toEqual([
      "app: the policy names this environment's Supabase project",
    ]);
  });

  it('fails open sign-ups, phone sign-in, or rows readable with the anon key', async () => {
    expect(await failed({ ...healthy(), signups: true })).toEqual(['auth: sign-ups off (invite-only)']);
    expect(await failed({ ...healthy(), phone: true })).toEqual(['auth: phone and anonymous sign-in off']);
    expect(await failed({ ...healthy(), rows: { screenings: [{ id: 1 }] } })).toEqual([
      'api: anon reads no screenings',
    ]);
  });

  it('passes an empty table anon may read, and fails a missing table or a gateway error', async () => {
    expect(await failed({ ...healthy(), rows: { profiles: [] } })).toEqual([]);
    expect(await failed({ ...healthy(), rows: { profiles: 404, coach_notes: 502 } })).toEqual([
      'api: anon reads no profiles',
      'api: anon reads no coach_notes',
    ]);
  });

  it('fails when a missing function would not answer 404 (the probes would prove nothing)', async () => {
    const f = fakeFetch(healthy());
    const everything401: typeof fetch = (input, init) =>
      (input instanceof Request ? input.url : input.toString()).includes('/functions/v1/not-a-function-')
        ? Promise.resolve(new Response('', { status: 401 }))
        : f(input, init);
    expect(await failed(healthy(), { fetch: everything401 })).toEqual([
      'functions: a missing one answers 404',
    ]);
  });

  it('fails a function missing (404) or broken (500)', async () => {
    const w = healthy();
    w.status['retention'] = 404;
    w.status['ics'] = 500;
    expect(await failed(w)).toEqual([
      'function retention: deployed, refuses a stranger',
      'function ics: deployed, refuses a stranger',
    ]);
  });

  it('expects 503 from the Calendly functions until their secrets are set', async () => {
    const w = healthy();
    w.status['calendly-webhook'] = 503;
    w.status['sync-calendly'] = 503;
    expect(await failed(w, { calendly: false })).toEqual([]);
    expect(await failed(healthy(), { calendly: false })).toHaveLength(2);
  });

  it('reports a network failure as a failed check, without a body', async () => {
    const checks = await run(healthy(), { fetch: () => Promise.reject(new TypeError('fetch failed')) });
    expect(checks.every((c) => !c.ok)).toBe(true);
    expect(checks.map((c) => c.detail)).toContain('TypeError');
  });

  it('waits for the new shell, and gives up if it never comes', async () => {
    let calls = 0;
    const fetchOld: typeof fetch = () => {
      calls++;
      return Promise.resolve(new Response(calls < 3 ? 'old' : SHELL));
    };
    expect(await waitForShell({ appUrl: APP, shell: SHELL, fetch: fetchOld }, 1000, 1)).toBe(true);
    expect(calls).toBe(3);
    const never: typeof fetch = () => Promise.resolve(new Response('old'));
    expect(await waitForShell({ appUrl: APP, shell: SHELL, fetch: never }, 20, 5)).toBe(false);
  });
});
