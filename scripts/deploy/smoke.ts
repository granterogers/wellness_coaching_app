/**
 * The deploy's smoke test, run against a freshly deployed environment (deploy.yml). It checks, with no
 * one's credentials but the public (anon) key:
 *
 * - the app: the deployed shell is the one just built, under the policy naming this environment's
 *   Supabase project, with the caching rules (scripts/headers.ts);
 * - Auth: invite-only, email codes on, phone and anonymous sign-in off;
 * - the API: the anon key reads no client's rows;
 * - every function is deployed and refuses a stranger (scripts/deploy/functions.ts).
 *
 * Prints one line per check and never a response body. Exit 1 if any check fails.
 *
 *   APP_URL=… SUPABASE_URL=… SUPABASE_ANON_KEY=… DIST=dist CALENDLY=true|false tsx scripts/deploy/smoke.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FUNCTIONS } from './functions';

export interface SmokeOptions {
  appUrl: string;
  supabaseUrl: string;
  anonKey: string;
  /** The built shell (dist/index.html) and one hashed asset's path, to compare with what's served. */
  shell: string;
  asset: string;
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
    const res = await get(`${app}/today`, { redirect: 'manual' });
    const csp = res.headers.get('content-security-policy') ?? '';
    check('app: /today answers 200', res.status === 200, `HTTP ${String(res.status)}`);
    check('app: the shell served is the one just built', (await res.text()) === o.shell);
    check(
      "app: the policy names this environment's Supabase project",
      csp.includes(`connect-src 'self' ${sb} `) && csp.includes("script-src 'self';"),
    );
    check('app: framing refused', res.headers.get('x-frame-options') === 'DENY');
  });
  await attempt('app: caching', async () => {
    const sw = await get(`${app}/sw.js`);
    check('app: /sw.js revalidated on every load', /no-cache/.test(sw.headers.get('cache-control') ?? ''));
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
    for (const table of ['profiles', 'completions', 'screenings', 'coach_notes']) {
      const res = await get(`${sb}/rest/v1/${table}?select=*&limit=1`, {
        headers: { apikey: o.anonKey, authorization: `Bearer ${o.anonKey}` },
      });
      const body = res.ok ? ((await res.json()) as unknown[]) : [];
      check(`api: anon reads no ${table}`, !res.ok || body.length === 0, `HTTP ${String(res.status)}`);
    }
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
  }
  return checks;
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
  const checks = await smoke({
    appUrl: need('APP_URL'),
    supabaseUrl: need('SUPABASE_URL'),
    anonKey: need('SUPABASE_ANON_KEY'),
    shell: readFileSync(join(dist, 'index.html'), 'utf8'),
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
