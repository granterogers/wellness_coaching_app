/**
 * The Edge Functions a deploy ships, by explicit name (never `push-selftest`, a local test aid), and
 * how each answers a request with no credentials once deployed with its secrets: the smoke test's
 * proof that the function is there and refuses strangers (Supabase answers 404 for a missing one).
 */
export interface DeployedFunction {
  name: string;
  /** Matches `verify_jwt` in supabase/config.jsonc (checked by functions.test.ts). */
  verifyJwt: boolean;
  /** The method and status a credential-less request gets. */
  probe: { method: 'GET' | 'POST'; status: number };
  /** Needs the Calendly secrets; until they're set it answers 503. */
  calendly?: true;
  /**
   * Called from the app in a browser (with the user's token): the browser's preflight carries no
   * token, so the gateway must let it through and the function allow the app's origin (APP_URL's),
   * its headers and POST. The local gateway answers preflights itself (`*`).
   */
  browser?: true;
}

export const FUNCTIONS: readonly DeployedFunction[] = [
  { name: 'invite-client', verifyJwt: true, probe: { method: 'POST', status: 401 }, browser: true },
  { name: 'delete-account', verifyJwt: true, probe: { method: 'POST', status: 401 }, browser: true },
  { name: 'voice-note-url', verifyJwt: true, probe: { method: 'POST', status: 401 }, browser: true },
  { name: 'practice-audio-url', verifyJwt: true, probe: { method: 'POST', status: 401 }, browser: true },
  { name: 'send-reminders', verifyJwt: false, probe: { method: 'POST', status: 401 } },
  { name: 'session-reminders', verifyJwt: false, probe: { method: 'POST', status: 401 } },
  // pg_cron (the shared secret) and the coach area (the coach's JWT, checked by PostgREST): no JWT at
  // the gateway, and the function answers the app's preflight itself.
  { name: 'coach-notify', verifyJwt: false, probe: { method: 'POST', status: 401 }, browser: true },
  { name: 'purge-voice-notes', verifyJwt: false, probe: { method: 'POST', status: 401 } },
  { name: 'retention', verifyJwt: false, probe: { method: 'POST', status: 401 } },
  { name: 'calendly-webhook', verifyJwt: false, probe: { method: 'POST', status: 401 }, calendly: true },
  { name: 'sync-calendly', verifyJwt: false, probe: { method: 'POST', status: 401 }, calendly: true },
  // The feed answers GET by token only; any other method is refused by the function itself.
  { name: 'ics', verifyJwt: false, probe: { method: 'POST', status: 405 } },
];

/** Functions in supabase/functions that are never deployed. */
export const NOT_DEPLOYED = ['push-selftest'] as const;

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  // `tsx scripts/deploy/functions.ts`: one line per function, "<name> <--no-verify-jwt or nothing>".
  for (const f of FUNCTIONS) console.log(`${f.name}${f.verifyJwt ? '' : ' --no-verify-jwt'}`);
}
