import { clear as clearKeyval } from 'idb-keyval';
import { AUTH_STORAGE_KEY, supabase } from './supabase';

/**
 * Email + 6-digit code sign-in (brief §5). Sign-ups are off on the server; `shouldCreateUser:
 * false` makes the request fail for unknown emails, and the caller shows the same wording either
 * way so nobody can find out who is a client.
 */
export type SendResult = 'sent' | 'offline';

/**
 * `sent` for every answer the server gives (a code was sent, the email is unknown, a rate limit),
 * so the screen is the same either way; `offline` only when the request never reached the server,
 * which says nothing about who is a client.
 */
export async function sendCode(email: string): Promise<SendResult> {
  try {
    const sb = await supabase();
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    return error && isNetworkFailure(error) ? 'offline' : 'sent';
  } catch (error) {
    return isNetworkFailure(error) ? 'offline' : 'sent';
  }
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
    // Never waited for: a slow or failed activation must not keep anyone from getting in.
    void activateMembership(data.session.user.id);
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
/** Link statuses that mean the client has accepted; nothing is left for them to activate. */
const ACCEPTED = new Set(['active', 'paused', 'ended']);
let inFlight: Promise<void> | null = null;
/** The user whose only links are withdrawn invites: nothing to do until the app starts again. */
let waitForNextStart: string | null = null;

/**
 * The first sign-in turns the invite into an active membership. The RPC is idempotent and its
 * answer is the same whether or not it changed anything, so afterwards the client reads its own
 * link: an accepted link ends the retries for good. Until then it runs after sign-in, on app start,
 * when the device comes back online and when the app returns to the foreground, so a failure never
 * leaves a client stuck as invited. Two cases stop early:
 * - a coach has no client link to accept, so the profile's role ends the retries for good;
 * - an invite that was withdrawn has nothing to accept now, so retries wait for the next app start
 *   (a re-sent invite brings the client back through its email link, which starts the app).
 * Never blocks getting in, and never throws.
 */
export function activateMembership(userId?: string): Promise<void> {
  inFlight ??= activate(userId).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function activate(userId?: string): Promise<void> {
  const id = userId ?? storedSession()?.user?.id;
  if (typeof id !== 'string' || id === '') return;
  try {
    if (localStorage.getItem(activatedKey(id)) === '1' || waitForNextStart === id) return;
    const sb = await supabase();
    const { error } = await sb.rpc('activate_my_membership');
    if (error) return;
    const { data, error: readError } = await sb.from('coach_clients').select('status').eq('client_id', id);
    if (readError) return;
    const links = data as { status: string }[];
    if (links.some((l) => ACCEPTED.has(l.status))) {
      localStorage.setItem(activatedKey(id), '1');
    } else if (links.length === 0) {
      const { data: me, error: meError } = await sb.from('profiles').select('role').eq('id', id);
      const role = ((me ?? []) as { role: string }[])[0]?.role;
      if (!meError && role === 'coach') localStorage.setItem(activatedKey(id), '1');
    } else if (links.every((l) => l.status === 'withdrawn')) {
      waitForNextStart = id;
    }
  } catch {
    // Retried on the next trigger.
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
