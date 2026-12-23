import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The one Supabase client. supabase-js loads on first use, so screens that never talk to the
 * back end (and the first paint of every screen) don't pay for it. Only the publishable anon key
 * reaches the browser; RLS is the security boundary (docs/ARCHITECTURE.md).
 */
let client: Promise<SupabaseClient> | null = null;

/** Where supabase-js keeps the session in localStorage. Fixed, so the route guard can read it. */
export const AUTH_STORAGE_KEY = 'grw-auth';

/**
 * How long one request to Supabase Auth may take before it counts as no answer. A token refresh on
 * a connection that never answers would otherwise wait for the browser's own timeout (minutes),
 * and every request needing the session waits for that refresh. auth-js reports an aborted request
 * as a retryable network error (AuthRetryableFetchError, status 0), the same as being offline: it
 * keeps the session and says nothing, so this never signs anyone out. It retries a failed refresh
 * itself within its 30 s tick, so a refresh gives up after about 30 s at most.
 */
export const AUTH_TIMEOUT_MS = 15_000;

/**
 * The client's fetch: requests to Auth (`/auth/v1/`) get AUTH_TIMEOUT_MS on top of any signal of
 * their own; everything else (PostgREST, Storage uploads, functions) goes as it came, with the
 * limits its callers set.
 */
export function boundedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes('/auth/v1/')) return fetch(input, init);
  const controller = new AbortController();
  const own = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  if (own?.aborted) controller.abort(own.reason);
  else
    own?.addEventListener(
      'abort',
      () => {
        controller.abort(own.reason);
      },
      { once: true },
    );
  // Left running after an answer, so a reply whose body never finishes is cut off too.
  setTimeout(() => {
    controller.abort(new DOMException('Supabase Auth did not answer in time', 'TimeoutError'));
  }, AUTH_TIMEOUT_MS);
  return fetch(input, { ...init, signal: controller.signal });
}

export class BackendNotConfigured extends Error {
  constructor() {
    super('Supabase is not configured for this build');
    this.name = 'BackendNotConfigured';
  }
}

export function supabase(): Promise<SupabaseClient> {
  client ??= (async () => {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
    if (!url || !key) throw new BackendNotConfigured();
    const { createClient } = await import('@supabase/supabase-js');
    const sb = createClient(url, key, {
      auth: {
        storageKey: AUTH_STORAGE_KEY,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        flowType: 'pkce',
      },
      global: { fetch: boundedFetch },
    });
    // supabase-js ends the session itself when the server refuses its refresh (revoked, or the
    // account deleted, on another device): this device's data goes too (auth.ts sessionEnded). A
    // refresh that only failed for want of a connection keeps the session and says nothing, so an
    // app opened offline is left alone. This page's own sign-out says SIGNED_OUT too; it is ignored.
    sb.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') void import('./auth').then((auth) => auth.sessionEnded());
    });
    return sb;
  })();
  // A failed load (offline, not configured) is retried on the next call.
  client.catch(() => {
    client = null;
  });
  return client;
}
