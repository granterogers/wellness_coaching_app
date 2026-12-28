import { clear as clearKeyval, delMany, keys as keyvalKeys } from 'idb-keyval';
import { AUTH_STORAGE_KEY, supabase } from './supabase';
import { ENDED_FLAG, holdSessionEnd, isLeaving } from './session-end';
import { forgetThisDevice } from './push-device';
import { PREFS_KEY } from '@/i18n/prefs';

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

export function isNetworkFailure(error: unknown): boolean {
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

/** The signed-in account's id as stored on this device, or null. Local and synchronous. */
export function localUserId(): string | null {
  const id = storedSession()?.user?.id;
  return typeof id === 'string' && id !== '' ? id : null;
}

const activatedKey = (userId: string) => `grw-activated:${userId}`;
const coachKey = (userId: string) => `grw-coach:${userId}`;
const coachListeners = new Set<() => void>();

/**
 * Does this device know the signed-in account is the coach's? Only the profile role says so, read
 * by activation or by the coach gate, and the coach gate clears it again for anyone it finds is not
 * the coach. Local and synchronous, like hasLocalSession: it decides where the app sends someone,
 * never what they may read (RLS does that).
 */
export function isKnownCoach(): boolean {
  const id = storedSession()?.user?.id;
  if (typeof id !== 'string' || id === '') return false;
  try {
    return localStorage.getItem(coachKey(id)) === '1';
  } catch {
    return false;
  }
}

/** Records that the signed-in account (or `userId`) is the coach's, and tells listeners. */
export function rememberCoach(userId?: string): void {
  const id = userId ?? storedSession()?.user?.id;
  if (typeof id !== 'string' || id === '') return;
  try {
    if (localStorage.getItem(coachKey(id)) === '1') return;
    localStorage.setItem(coachKey(id), '1');
  } catch {
    return;
  }
  coachListeners.forEach((listener) => {
    listener();
  });
}

/** Forgets a coach role this device recorded for the signed-in account (its role is not coach). */
export function forgetCoach(userId?: string): void {
  const id = userId ?? storedSession()?.user?.id;
  if (typeof id !== 'string' || id === '') return;
  try {
    localStorage.removeItem(coachKey(id));
  } catch {
    // Storage unavailable: nothing was recorded.
  }
}

/** Called when the device learns that the signed-in account is the coach's. */
export function onCoachKnown(listener: () => void): () => void {
  coachListeners.add(listener);
  return () => {
    coachListeners.delete(listener);
  };
}
/** Link statuses that mean the client has accepted; nothing is left for them to activate. */
const ACCEPTED = new Set(['active', 'paused', 'ended']);
let inFlight: Promise<void> | null = null;

/**
 * The first sign-in turns the invite into an active membership. The RPC is idempotent and its
 * answer is the same whether or not it changed anything, so afterwards the client reads its own
 * link: an accepted link ends the retries for good. Until then it runs after sign-in, on app start,
 * when the device comes back online and when the app returns to the foreground, so a failure, or
 * an invite that was withdrawn and later re-sent (the same link row returns to invited), never
 * leaves a client stuck as invited. A coach has no client link to accept, so the profile's role
 * ends the retries for good. Never blocks getting in, and never throws.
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
    if (localStorage.getItem(activatedKey(id)) === '1') return;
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
      if (!meError && role === 'coach') {
        localStorage.setItem(activatedKey(id), '1');
        rememberCoach(id);
      }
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
  holdSessionEnd(true);
  try {
    // While still signed in: the server forgets this browser, so the next person here gets no reminders.
    await forgetThisDevice().catch(() => undefined);
    const sb = await supabase();
    await sb.auth.signOut({ scope: 'local' });
  } catch {
    // Not configured or offline: the local clean-up below still removes the session.
  } finally {
    await clearLocalData();
    go('/join');
  }
}

/**
 * supabase-js ended the session itself: the server refused its refresh. Usually it was revoked, or
 * the account deleted, on another device; but a lost reply to an earlier refresh or a rate limit is
 * refused the same way. So this device's data goes, as on signing out, except the writes and voice
 * notes not yet sent: they are kept under the account's own id and go out only if that person signs
 * in here again (each write once, by its id). Sign-in opens saying why. The browser drops its push
 * subscription (the server can't be asked to forget it without a session; the push service then
 * tells it the address is gone).
 */
export async function sessionEnded(
  go: (path: string) => void = (path) => {
    location.replace(path);
  },
): Promise<void> {
  // This page's own sign-out (or account deletion) also makes supabase-js say SIGNED_OUT.
  if (isLeaving()) return;
  holdSessionEnd(true);
  const coach = location.pathname.startsWith('/coach');
  await forgetThisDevice(1000).catch(() => undefined);
  await clearLocalData({ keepUnsent: true });
  try {
    sessionStorage.setItem(ENDED_FLAG, '1');
  } catch {
    // No storage: sign-in opens without the explanation.
  }
  go(coach ? '/join?next=coach' : '/join');
}

const DELETE_WAIT_MS = 2000;

/** Keys of writes and voice notes not yet sent, each under its account's id (queue.ts, voiceOutbox.ts). */
const UNSENT = /^grw-(queue|voice|voice-audio):/;
/** idb-keyval's own database, which holds them. */
const KEYVAL_DB = 'keyval-store';

/**
 * Everything this app keeps on the device. `keepUnsent`: except writes and voice notes not yet sent
 * (each account's own; they replay only for that account).
 */
export async function clearLocalData({ keepUnsent = false }: { keepUnsent?: boolean } = {}): Promise<void> {
  if (keepUnsent) {
    const all = await keyvalKeys().catch(() => [] as IDBValidKey[]);
    await delMany(all.filter((k) => !(typeof k === 'string' && UNSENT.test(k)))).catch(() => undefined);
  } else {
    await clearKeyval().catch(() => undefined);
  }
  if (typeof indexedDB !== 'undefined' && 'databases' in indexedDB) {
    const dbs = (await indexedDB.databases().catch(() => [])).filter(
      ({ name }) => !(keepUnsent && name === KEYVAL_DB),
    );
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
    const kept = devicePreferences();
    localStorage.clear();
    sessionStorage.clear();
    if (kept) localStorage.setItem(PREFS_KEY, kept);
  } catch {
    // Storage can be unavailable (private mode); nothing to clear then.
  }
}

/**
 * This device's language and theme, to keep through a sign-out or deletion: a device setting, not
 * the person's data (DECISIONS 2026-12-28), so sign-in stays as the device was. Only those two
 * fields, never when they were set: the next account's own settings always apply once loaded.
 */
function devicePreferences(): string | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return null;
    const { locale, theme } = raw as Record<string, unknown>;
    const kept = {
      ...(locale === 'en' || locale === 'es' ? { locale } : {}),
      ...(theme === 'light' || theme === 'dark' || theme === 'system' ? { theme } : {}),
    };
    return Object.keys(kept).length > 0 ? JSON.stringify(kept) : null;
  } catch {
    return null;
  }
}
