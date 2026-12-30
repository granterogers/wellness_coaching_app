/**
 * The deploy's smoke test, run against a freshly deployed environment (deploy.yml). It checks, with no
 * one's credentials but the public (anon) key:
 *
 * - the app: the deployed shell is the one just built, under the policy naming this environment's
 *   Supabase project, with the caching rules (scripts/headers.ts), and /join is sign-in drawn ahead
 *   (join.html, scripts/prerender.ts);
 * - Auth: invite-only, email codes on, phone and anonymous sign-in off;
 * - the API: the anon key reads no client's rows;
 * - every function is deployed and refuses a stranger (scripts/deploy/functions.ts), and the browser
 *   may call those the app calls from the app's origin (their preflight, which carries no token).
 *   For the functions that check a token, the 401 comes from the gateway, so it doesn't prove the
 *   function starts: that shows on the first real call (staging, by hand).
 *
 * Prints one line per check and never a response body. Exit 1 if any check fails.
 *
 *   APP_URL=… SUPABASE_URL=… SUPABASE_ANON_KEY=… DIST=dist CALENDLY=true|false tsx scripts/deploy/smoke.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FUNCTIONS } from './functions';
import { themeBootSource } from '../headers';

export interface SmokeOptions {
  appUrl: string;
  supabaseUrl: string;
  anonKey: string;
  /** The built shell (dist/index.html) and one hashed asset's path, to compare with what's served. */
  shell: string;
  asset: string;
  /** Sign-in drawn ahead (dist/join.html, DECISIONS 2026-12-29), when built: Pages must serve it at /join. */
  drawn?: string;
  /** Whether the Calendly secrets are set (without them, the two Calendly functions answer 503). */
  calendly: boolean;
  fetch?: typeof fetch;
}

export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

const trim = (u: string) => u.replace(/\/+$/, '');
/** What supabase-js sends with `functions.invoke` (a JSON body, no region, no tracing). */
export const PREFLIGHT_HEADERS = ['authorization', 'apikey', 'content-type', 'x-client-info'];
const listed = (h: string | null) => (h ?? '').split(',').map((x) => x.trim().toLowerCase());
/**
 * The shell as a visitor's browser asks for it: no cache-busting headers. Asking with `no-store`
 * sends `Cache-Control: no-cache`, which a proxy in front of Pages (the domain's own Cloudflare
 * zone, since 2026-12-28) answers fresh while ordinary requests still get the old shell, so the wait
 * and the check would see different deployments.
 */
export const SHELL_REQUEST: RequestInit = { redirect: 'manual' };
const loopback = (u: string) => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname);

export async function smoke(o: SmokeOptions): Promise<Check[]> {
  const get = o.fetch ?? fetch;
  const app = trim(o.appUrl);
  const sb = trim(o.supabaseUrl);
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail?: string) => {
    checks.push(detail === undefined || ok ? { name, ok } : { name, ok, detail });
  };
  const attempt = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (e) {
      check(name, false, e instanceof Error ? e.name : 'error');
    }
  };

  await attempt('app: the new shell, under the policy', async () => {
    const res = await get(`${app}/today`, SHELL_REQUEST);
    const csp = res.headers.get('content-security-policy') ?? '';
    check('app: /today answers 200', res.status === 200, `HTTP ${String(res.status)}`);
    check('app: the shell served is the one just built', (await res.text()) === o.shell);
    check(
      "app: the policy names this environment's Supabase project",
      csp.includes(`connect-src 'self' ${sb} `) && csp.includes(`script-src 'self' ${themeBootSource()};`),
    );
    check('app: framing refused', res.headers.get('x-frame-options') === 'DENY');
  });
  const drawn = o.drawn;
  if (drawn !== undefined) {
    await attempt('app: sign-in arrives drawn', async () => {
      const res = await get(`${app}/join`, SHELL_REQUEST);
      const ok = res.status === 200;
      check(
        'app: /join serves sign-in drawn ahead (join.html)',
        ok && (await res.text()) === drawn,
        ok ? 'a different page' : `HTTP ${String(res.status)}`,
      );
    });
  }
  await attempt('app: caching', async () => {
    const sw = await get(`${app}/sw.js`);
    check('app: /sw.js revalidated on every load', /no-cache/.test(sw.headers.get('cache-control') ?? ''));
    const join = await get(`${app}/join`, SHELL_REQUEST);
    check('app: /join revalidated on every load', /no-cache/.test(join.headers.get('cache-control') ?? ''));
    const asset = await get(`${app}/${o.asset}`);
    check(
      'app: hashed assets cached for a year',
      asset.status === 200 && /immutable/.test(asset.headers.get('cache-control') ?? ''),
    );
  });
  await attempt('auth: settings', async () => {
    const res = await get(`${sb}/auth/v1/settings`, { headers: { apikey: o.anonKey } });
    const s = (await res.json()) as {
      disable_signup?: boolean;
      external?: Record<string, boolean>;
    };
    check('auth: sign-ups off (invite-only)', s.disable_signup === true);
    check('auth: email codes on', s.external?.email === true);
    check(
      'auth: phone and anonymous sign-in off',
      s.external?.phone === false && s.external.anonymous_users !== true,
    );
  });
  await attempt('api: the anon key reads nothing', async () => {
    for (const table of ['profiles', 'completions', 'screenings', 'coach_notes', 'messages']) {
      const res = await get(`${sb}/rest/v1/${table}?select=*&limit=1`, {
        headers: { apikey: o.anonKey, authorization: `Bearer ${o.anonKey}` },
      });
      // Refused for want of a grant (401, 42501), or allowed and empty. Anything else (a missing
      // table, a gateway error) proves nothing, so it fails.
      const body = (await res.json().catch(() => null)) as unknown;
      const refused = res.status === 401 && (body as { code?: unknown } | null)?.code === '42501';
      const empty = res.status === 200 && Array.isArray(body) && body.length === 0;
      check(`api: anon reads no ${table}`, refused || empty, `HTTP ${String(res.status)}`);
    }
  });
  await attempt('functions: a missing one answers 404', async () => {
    // The control: what the probes below must never get.
    const res = await get(`${sb}/functions/v1/not-a-function-${String(Date.now())}`, {
      method: 'POST',
      body: '{}',
    });
    check('functions: a missing one answers 404', res.status === 404, `HTTP ${String(res.status)}`);
  });
  for (const f of FUNCTIONS) {
    await attempt(`function ${f.name}`, async () => {
      const res = await get(`${sb}/functions/v1/${f.name}`, {
        method: f.probe.method,
        headers: { 'content-type': 'application/json' },
        ...(f.probe.method === 'POST' ? { body: '{}' } : {}),
      });
      const expected = f.calendly && !o.calendly ? 503 : f.probe.status;
      check(
        `function ${f.name}: deployed, refuses a stranger`,
        res.status === expected,
        `HTTP ${String(res.status)}, expected ${String(expected)}`,
      );
    });
    if (!f.browser) continue;
    await attempt(`function ${f.name}: preflight`, async () => {
      const origin = new URL(app).origin;
      const res = await get(`${sb}/functions/v1/${f.name}`, {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': 'POST',
          'access-control-request-headers': PREFLIGHT_HEADERS.join(', '),
        },
      });
      // The function allows the app's origin itself. Only a local gateway answers `*` for it, and
      // `*` never covers Authorization in the allowed headers, so each header must be named.
      const allowed = res.headers.get('access-control-allow-origin');
      const headers = listed(res.headers.get('access-control-allow-headers'));
      const missing = PREFLIGHT_HEADERS.filter((h) => !headers.includes(h));
      const post = listed(res.headers.get('access-control-allow-methods')).includes('post');
      check(
        `function ${f.name}: the app's preflight is allowed`,
        res.ok && (allowed === origin || (allowed === '*' && loopback(sb))) && missing.length === 0 && post,
        `HTTP ${String(res.status)}, allowed origin ${allowed ?? 'none'}, missing headers ${missing.join(' ') || 'none'}, POST ${post ? 'allowed' : 'not allowed'}`,
      );
    });
  }
  return checks;
}

/**
 * Waits until Pages serves the new shell (and, given `drawn`, the new join.html at /join: a sighting
 * needs both) `settle` times in a row. Just after an upload, Pages can
 * answer with either deployment for a while (1.0.4's staging deploy saw the new shell, then the old
 * one on the next request), so one sighting isn't enough. Gives up after `timeoutMs`; `seen`, if
 * given, counts every sighting, so a timeout can tell "never served" from "never settled".
 */
export async function waitForShell(
  o: Pick<SmokeOptions, 'appUrl' | 'shell' | 'drawn' | 'fetch'>,
  timeoutMs = 300_000,
  stepMs = 10_000,
  settle = 1,
  seen?: { count: number },
): Promise<boolean> {
  const get = o.fetch ?? fetch;
  const end = Date.now() + timeoutMs;
  const needed = Math.max(1, settle);
  let inARow = 0;
  for (;;) {
    let fresh = false;
    try {
      const res = await get(`${trim(o.appUrl)}/today`, SHELL_REQUEST);
      fresh = res.status === 200 && (await res.text()) === o.shell;
      // And sign-in drawn ahead, when built: the old deployment answers /join with its own page.
      if (fresh && o.drawn !== undefined) {
        const join = await get(`${trim(o.appUrl)}/join`, SHELL_REQUEST);
        fresh = join.status === 200 && (await join.text()) === o.drawn;
      }
    } catch {
      // not reachable yet
    }
    if (fresh && seen) seen.count++;
    inARow = fresh ? inARow + 1 : 0;
    if (inARow >= needed) return true;
    if (Date.now() + stepMs > end) return false;
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

/** One hashed file under dist/assets (a script), to check the immutable caching rule. */
export function anAsset(dist: string): string {
  const file = readdirSync(join(dist, 'assets')).find((f) => f.endsWith('.js'));
  if (!file) throw new Error('no built asset to check');
  return `assets/${file}`;
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const need = (name: string) => {
    const v = process.env[name];
    if (!v) throw new Error(`${name} is not set`);
    return v;
  };
  const dist = process.env['DIST'] ?? 'dist';
  const shell = readFileSync(join(dist, 'index.html'), 'utf8');
  const drawn = readFileSync(join(dist, 'join.html'), 'utf8');
  // The only wait: for Pages to serve the new deployment (its shell at /today and its sign-in at
  // /join), eight times in a row 5 s apart once it shows (three in a row then the old shell on the
  // next request: 1.3.1's production deploy, DECISIONS 2026-12-29). The checks themselves run once.
  const seen = { count: 0 };
  if (!(await waitForShell({ appUrl: need('APP_URL'), shell, drawn }, 420_000, 5_000, 8, seen))) {
    console.log(
      seen.count
        ? `FAIL app: the new shell was served ${String(seen.count)} times but never 8 in a row (7 minutes)`
        : 'FAIL app: the new shell was never served (7 minutes)',
    );
    process.exit(1);
  }
  const checks = await smoke({
    appUrl: need('APP_URL'),
    supabaseUrl: need('SUPABASE_URL'),
    anonKey: need('SUPABASE_ANON_KEY'),
    shell,
    drawn,
    asset: anAsset(dist),
    calendly: process.env['CALENDLY'] === 'true',
  });
  for (const c of checks)
    console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail && !c.ok ? ` (${c.detail})` : ''}`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(
    failed ? `${String(failed)} smoke checks failed` : `all ${String(checks.length)} smoke checks passed`,
  );
  process.exitCode = failed ? 1 : 0;
}
