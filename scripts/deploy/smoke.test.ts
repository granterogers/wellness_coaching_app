// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../headers';
import { FUNCTIONS } from './functions';
import { SHELL_REQUEST, smoke, waitForShell, type SmokeOptions } from './smoke';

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
  /** How each function answers the app's preflight: its status and allowed origin. */
  preflight?: Record<string, { status: number; origin: string | null; headers?: string; methods?: string }>;
  /** What /join serves (join.html), and its caching. */
  drawn?: string;
  joinCache?: string;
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
      if (url.pathname === '/join')
        return respond(w.drawn ?? '', 200, { 'cache-control': w.joinCache ?? 'no-cache' });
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
    if (url.pathname.startsWith('/functions/v1/') && init?.method === 'OPTIONS') {
      const name = url.pathname.slice('/functions/v1/'.length);
      const sent = new Headers(init.headers);
      expect(sent.get('origin')).toBe(APP);
      expect(sent.get('authorization')).toBeNull(); // a browser's preflight carries no token
      expect(sent.get('access-control-request-method')).toBe('POST');
      expect(sent.get('access-control-request-headers')).toBe(
        'authorization, apikey, content-type, x-client-info',
      );
      const p: { status: number; origin: string | null; headers?: string; methods?: string } =
        w.preflight?.[name] ??
        (w.status[name] ? { status: 204, origin: APP } : { status: 404, origin: null });
      const headers: Record<string, string> = {
        'access-control-allow-headers': p.headers ?? 'authorization, x-client-info, apikey, content-type',
        'access-control-allow-methods': p.methods ?? 'POST, OPTIONS',
      };
      if (p.origin) headers['access-control-allow-origin'] = p.origin;
      // A 204 carries no body at all.
      return Promise.resolve(new Response(p.status === 204 ? null : '', { status: p.status, headers }));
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

  it("checks the app's preflight for exactly the functions the app calls", async () => {
    const names = (await run(healthy())).map((c) => c.name);
    const app = ['invite-client', 'delete-account', 'voice-note-url', 'practice-audio-url', 'coach-notify']; // src: functions.invoke(…): the practice sheet, Notifications
    for (const f of FUNCTIONS)
      expect(names.includes(`function ${f.name}: the app's preflight is allowed`)).toBe(app.includes(f.name));
    const all = "function invite-client: the app's preflight is allowed";
    const one = (p: NonNullable<World['preflight']>[string], extra?: Partial<SmokeOptions>) =>
      failed({ ...healthy(), preflight: { 'invite-client': p } }, extra);
    // The gateway refusing the preflight (no token), even naming the app.
    expect(await one({ status: 401, origin: APP })).toEqual([all]);
    expect(await one({ status: 401, origin: null })).toEqual([all]);
    // The function not knowing the app's origin (APP_URL unset or another app's).
    expect(await one({ status: 204, origin: 'https://app.grantrogerswellness.com' })).toEqual([all]);
    // Headers or methods the browser needs missing: `*` doesn't cover authorization.
    expect(await one({ status: 204, origin: APP, headers: 'apikey, content-type, x-client-info' })).toEqual([
      all,
    ]);
    expect(await one({ status: 204, origin: APP, headers: '*' })).toEqual([all]);
    expect(await one({ status: 204, origin: APP, methods: 'GET, OPTIONS' })).toEqual([all]);
    // Case and spacing don't matter.
    expect(
      await one({
        status: 200,
        origin: APP,
        headers: 'Authorization,APIKEY , Content-Type,X-Client-Info',
        methods: 'post',
      }),
    ).toEqual([]);
    // `*` for the origin: only from a local gateway, which answers preflights itself.
    expect(await one({ status: 200, origin: '*' })).toEqual([all]);
  });

  it("accepts a local gateway's `*` for the app's preflight", async () => {
    const local = 'http://127.0.0.1:54321';
    const checks = await smoke({
      appUrl: `${APP}/`,
      supabaseUrl: local,
      anonKey: 'anon',
      shell: SHELL,
      asset: 'assets/index-abc.js',
      calendly: true,
      fetch: (input, init) =>
        fakeFetch({ ...healthy(), preflight: { 'invite-client': { status: 200, origin: '*' } } })(
          (input as string).replace(local, SB),
          init,
        ),
    });
    expect(checks.find((c) => c.name === "function invite-client: the app's preflight is allowed")?.ok).toBe(
      true,
    );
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

  it('waits until the new shell is served several times in a row, not just once', async () => {
    // As Pages answered 1.0.4's staging deploy: new, old, then new from then on.
    const answers = ['old', SHELL, 'old', SHELL, SHELL, SHELL];
    let calls = 0;
    const flapping: typeof fetch = () => Promise.resolve(new Response(answers[Math.min(calls++, 5)]));
    expect(await waitForShell({ appUrl: APP, shell: SHELL, fetch: flapping }, 1000, 1, 3)).toBe(true);
    expect(calls).toBe(6);
    const neverSettles: typeof fetch = () => Promise.resolve(new Response(calls++ % 2 ? SHELL : 'old'));
    calls = 0;
    const seen = { count: 0 };
    expect(await waitForShell({ appUrl: APP, shell: SHELL, fetch: neverSettles }, 30, 1, 3, seen)).toBe(
      false,
    );
    expect(seen.count).toBeGreaterThan(0);
  });

  it('a request that fails, or answers other than 200, between sightings starts the count again', async () => {
    for (const miss of [
      () => Promise.reject(new TypeError('fetch failed')),
      () => Promise.resolve(new Response(SHELL, { status: 404 })),
    ]) {
      let calls = 0;
      const f: typeof fetch = () => (calls++ === 2 ? miss() : Promise.resolve(new Response(SHELL)));
      expect(await waitForShell({ appUrl: APP, shell: SHELL, fetch: f }, 1000, 1, 3)).toBe(true);
      expect(calls).toBe(6);
    }
  });

  it('waits on the same request as the check, with no cache-busting', async () => {
    const asked: (RequestInit | undefined)[] = [];
    const f: typeof fetch = (_url, init) => {
      asked.push(init);
      return Promise.resolve(new Response(SHELL));
    };
    expect(await waitForShell({ appUrl: APP, shell: SHELL, fetch: f }, 1000, 1, 2)).toBe(true);
    expect(asked).toEqual([SHELL_REQUEST, SHELL_REQUEST]);
    expect(SHELL_REQUEST.cache).toBeUndefined();
    expect(new Headers(SHELL_REQUEST.headers).has('cache-control')).toBe(false);
  });

  it('checks the shell on the same request as the wait', async () => {
    const asked: (RequestInit | undefined)[] = [];
    const base = fakeFetch(healthy());
    const f: typeof fetch = (input, init) => {
      if (new URL(input instanceof Request ? input.url : input.toString()).pathname === '/today') {
        asked.push(init);
      }
      return base(input, init);
    };
    expect((await run(healthy(), { fetch: f })).filter((c) => !c.ok)).toEqual([]);
    expect(asked).toEqual([SHELL_REQUEST]);
  });

  it('asks for at least one sighting, whatever settle says', async () => {
    const never: typeof fetch = () => Promise.resolve(new Response('old'));
    expect(await waitForShell({ appUrl: APP, shell: SHELL, fetch: never }, 20, 5, 0)).toBe(false);
  });

  describe('sign-in drawn ahead (join.html)', () => {
    const DRAWN = '<!doctype html><html lang="en" data-prerender><div id="root" data-prerendered>';
    /** The healthy world, with Pages answering /join as given. */
    const serving = (body: string, status = 200): typeof fetch => {
      const rest = fakeFetch(healthy());
      return (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        if (url.origin === APP && url.pathname === '/join') {
          return Promise.resolve(new Response(body, { status, headers: { 'cache-control': 'no-cache' } }));
        }
        return rest(input, init);
      };
    };

    it('passes when Pages serves the page just built at /join, revalidated on every load', async () => {
      const checks = await run(healthy(), { drawn: DRAWN, fetch: serving(DRAWN) });
      expect(checks.filter((c) => !c.ok)).toEqual([]);
      expect(checks.map((c) => c.name)).toEqual(
        expect.arrayContaining([
          'app: /join serves sign-in drawn ahead (join.html)',
          'app: /join revalidated on every load',
        ]),
      );
    });

    it('fails when /join is another page (the bare shell, the old deployment’s) or missing, saying which', async () => {
      const other = await run(healthy(), { drawn: DRAWN, fetch: serving(SHELL) });
      expect(other.filter((c) => !c.ok)).toEqual([
        { name: 'app: /join serves sign-in drawn ahead (join.html)', ok: false, detail: 'a different page' },
      ]);
      const missing = await run(healthy(), { drawn: DRAWN, fetch: serving('', 404) });
      expect(missing.filter((c) => !c.ok)).toEqual([
        { name: 'app: /join serves sign-in drawn ahead (join.html)', ok: false, detail: 'HTTP 404' },
      ]);
    });

    it('fails when /join may be kept by a cache without asking again', async () => {
      expect(await failed({ ...healthy(), joinCache: 'public, max-age=3600' })).toEqual([
        'app: /join revalidated on every load',
      ]);
      expect(await failed({ ...healthy(), joinCache: '' })).toEqual(['app: /join revalidated on every load']);
    });

    it('waits until both the shell and join.html are the new ones, in a row', async () => {
      // Pages flapping between deployments: the new shell with the old /join counts as no sighting.
      const answers: [string, string][] = [
        [SHELL, 'old join'],
        [SHELL, DRAWN],
        [SHELL, 'old join'],
        [SHELL, DRAWN],
        [SHELL, DRAWN],
        [SHELL, DRAWN],
      ];
      let round = 0;
      const asked: string[] = [];
      const f: typeof fetch = (input) => {
        const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
        asked.push(path);
        const [today, join] = answers[Math.min(round, answers.length - 1)] ?? [SHELL, DRAWN];
        if (path === '/join') {
          round++;
          return Promise.resolve(new Response(join));
        }
        return Promise.resolve(new Response(today));
      };
      expect(await waitForShell({ appUrl: APP, shell: SHELL, drawn: DRAWN, fetch: f }, 1000, 1, 3)).toBe(
        true,
      );
      expect(round).toBe(6);
      expect(asked.filter((p) => p === '/today')).toHaveLength(6);

      // The old shell: /join isn't asked for that round.
      asked.length = 0;
      const old: typeof fetch = (input) => {
        const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
        asked.push(path);
        return Promise.resolve(new Response(path === '/join' ? DRAWN : 'old'));
      };
      expect(await waitForShell({ appUrl: APP, shell: SHELL, drawn: DRAWN, fetch: old }, 20, 5)).toBe(false);
      expect(asked).not.toContain('/join');

      // join.html never the new one: never settled, however often the shell is.
      const seen = { count: 0 };
      const stale: typeof fetch = (input) => {
        const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
        return Promise.resolve(new Response(path === '/join' ? 'old join' : SHELL));
      };
      expect(
        await waitForShell({ appUrl: APP, shell: SHELL, drawn: DRAWN, fetch: stale }, 20, 5, 2, seen),
      ).toBe(false);
      expect(seen.count).toBe(0);
    });
  });
});
