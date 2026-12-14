import { clear as clearKeyval } from 'idb-keyval';
import { AUTH_STORAGE_KEY, supabase } from './supabase';

/**
 * Email + 6-digit code sign-in (brief §5). Sign-ups are off on the server; `shouldCreateUser:
 * false` makes the request fail for unknown emails, and the caller shows the same wording either
 * way so nobody can find out who is a client.
 */
export async function sendCode(email: string): Promise<void> {
  const sb = await supabase();
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) throw error;
}

/** `offline`: the request never reached the server, so the code may well be right. */
export type VerifyResult = 'ok' | 'invalid' | 'offline';

function isNetworkFailure(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (error instanceof TypeError) return true;
  return error instanceof Error && error.name === 'AuthRetryableFetchError';
}

export async function verifyCode(email: string, token: string): Promise<VerifyResult> {
  try {
    const sb = await supabase();
    const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
    if (error) return isNetworkFailure(error) ? 'offline' : 'invalid';
    if (!data.session) return 'invalid';
    await activateMembership(data.session.user.id);
    return 'ok';
  } catch (error) {
    return isNetworkFailure(error) ? 'offline' : 'invalid';
  }
}

interface StoredSession {
  refresh_token?: unknown;
  user?: { id?: unknown };
}

function storedSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const session = parsed as StoredSession;
    return typeof session.refresh_token === 'string' && session.refresh_token !== '' ? session : null;
  } catch {
    return null;
  }
}

/**
 * Is a session stored on this device? Synchronous and offline-safe: it reads what supabase-js
 * persisted and never refreshes, so an installed app opened offline still gets its screens. A
 * session the server has since revoked is caught by the first request that needs it.
 */
export function hasLocalSession(): boolean {
  return storedSession() !== null;
}

const activatedKey = (userId: string) => `grw-activated:${userId}`;

/**
 * The first sign-in turns the invite into an active membership. The RPC is idempotent; it runs
 * after every sign-in and on every app start until it has succeeded once for this user on this
 * device, so a failure (offline, a slow network) never leaves a client stuck as invited. A failure
 * never blocks getting in.
 */
export async function activateMembership(userId?: string): Promise<void> {
  const id = userId ?? storedSession()?.user?.id;
  if (typeof id !== 'string' || id === '') return;
  try {
    if (localStorage.getItem(activatedKey(id)) === '1') return;
    const sb = await supabase();
    const { error } = await sb.rpc('activate_my_membership');
    if (!error) localStorage.setItem(activatedKey(id), '1');
  } catch {
    // Retried on the next sign-in or app start.
  }
}

/**
 * Signing out clears this user's queued writes and caches (brief §5), then reloads into /join.
 * The hard navigation is part of the clean-up: it drops the in-memory query cache and closes this
 * page's IndexedDB connections, so a delete that was blocked by them completes, and the next
 * page's own open waits behind that delete (IndexedDB queues opens behind a pending delete).
 */
export async function signOut(
  go: (path: string) => void = (path) => {
    location.replace(path);
  },
): Promise<void> {
  try {
    const sb = await supabase();
    await sb.auth.signOut({ scope: 'local' });
  } catch {
    // Not configured or offline: the local clean-up below still removes the session.
  } finally {
    await clearLocalData();
    go('/join');
  }
}

const DELETE_WAIT_MS = 2000;

export async function clearLocalData(): Promise<void> {
  await clearKeyval().catch(() => undefined);
  if (typeof indexedDB !== 'undefined' && 'databases' in indexedDB) {
    const dbs = await indexedDB.databases().catch(() => []);
    await Promise.all(
      dbs.map(
        ({ name }) =>
          new Promise<void>((resolve) => {
            if (!name) {
              resolve();
              return;
            }
            const req = indexedDB.deleteDatabase(name);
            // `blocked` is expected while this page still holds a connection (idb-keyval keeps
            // one open). The delete stays queued and completes when signOut's reload closes it.
            // A delete queued behind an earlier one fires nothing until then, so never wait long.
            const timer = setTimeout(resolve, DELETE_WAIT_MS);
            req.onsuccess =
              req.onerror =
              req.onblocked =
                () => {
                  clearTimeout(timer);
                  resolve();
                };
          }),
      ),
    );
  }
  // Runtime caches only hold fonts and images (never API responses), but they are per-user state.
  if (typeof caches !== 'undefined') {
    const keys = await caches.keys().catch(() => []);
    await Promise.all(keys.filter((k) => !k.startsWith('workbox-precache')).map((k) => caches.delete(k)));
  }
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    // Storage can be unavailable (private mode); nothing to clear then.
  }
}
