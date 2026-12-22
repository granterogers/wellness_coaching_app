/**
 * Realtime: private channels only (the dashboard's "Allow public access" off; DECISIONS 2026-12-16).
 * The app uses only private topics (`roster:<coach id>`, authorised by RLS); a public channel would let
 * anyone with the publishable key use the project's Realtime quota.
 *
 *   tsx scripts/deploy/realtime.ts --project <ref>
 *
 * Env: SUPABASE_ACCESS_TOKEN. Sets `private_only` through the Management API when it isn't already on.
 * A token without the Realtime config permission gets a warning (with what to do), not a failure, so
 * the deploy goes on; anything else that goes wrong fails it. The token is never printed.
 */
import { fileURLToPath } from 'node:url';

const API = 'https://api.supabase.com/v1/projects';

export type Fetch = (url: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

interface Config {
  private_only?: boolean | null;
}

export type Outcome =
  | { kind: 'already' }
  | { kind: 'set' }
  | { kind: 'no-permission'; status: number }
  | { kind: 'failed'; status: number };

export async function makeRealtimePrivate(project: string, token: string, fetch: Fetch): Promise<Outcome> {
  if (!/^[a-z0-9]{20}$/.test(project)) throw new Error('--project must be a project ref');
  const url = `${API}/${project}/config/realtime`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const now = await fetch(url, { headers });
  if (now.status === 401 || now.status === 403) return { kind: 'no-permission', status: now.status };
  if (!now.ok) return { kind: 'failed', status: now.status };
  if (((await now.json()) as Config | null)?.private_only === true) return { kind: 'already' };
  const set = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify({ private_only: true }) });
  if (set.status === 401 || set.status === 403) return { kind: 'no-permission', status: set.status };
  if (!set.ok) return { kind: 'failed', status: set.status };
  // Read back: an accepted change that didn't take (a renamed field) must not pass as done.
  const after = await fetch(url, { headers });
  if (!after.ok) return { kind: 'failed', status: after.status };
  return ((await after.json()) as Config | null)?.private_only === true
    ? { kind: 'set' }
    : { kind: 'failed', status: after.status };
}

/** What to print, and whether the deploy fails. */
export function report(outcome: Outcome): { line: string; fail: boolean } {
  switch (outcome.kind) {
    case 'already':
      return { line: 'realtime: private channels only (already)', fail: false };
    case 'set':
      return { line: 'realtime: private channels only (set now)', fail: false };
    case 'no-permission':
      return {
        line:
          `::warning::Realtime public access is still allowed: the access token may not change Realtime ` +
          `settings (HTTP ${outcome.status}). Give the token read and write on Realtime config, or turn off ` +
          `"Allow public access" in the dashboard (Realtime → Settings).`,
        fail: false,
      };
    case 'failed':
      return {
        line: `::error::Realtime settings could not be read or changed (HTTP ${outcome.status}).`,
        fail: true,
      };
  }
}

async function main(): Promise<void> {
  const at = process.argv.indexOf('--project');
  const project = at > -1 ? (process.argv[at + 1] ?? '') : '';
  const token = process.env.SUPABASE_ACCESS_TOKEN ?? '';
  if (!token) throw new Error('SUPABASE_ACCESS_TOKEN is missing');
  const { line, fail } = report(await makeRealtimePrivate(project, token, (u, i) => fetch(u, i)));
  console.log(line);
  if (fail) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(`::error::${e instanceof Error ? e.message : 'realtime settings failed'}`);
    process.exitCode = 1;
  });
}
