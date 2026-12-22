import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The one Supabase client. supabase-js loads on first use, so screens that never talk to the
 * back end (and the first paint of every screen) don't pay for it. Only the publishable anon key
 * reaches the browser; RLS is the security boundary (docs/ARCHITECTURE.md).
 */
let client: Promise<SupabaseClient> | null = null;

/** Where supabase-js keeps the session in localStorage. Fixed, so the route guard can read it. */
export const AUTH_STORAGE_KEY = 'grw-auth';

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
