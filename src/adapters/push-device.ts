import { supabase } from './supabase';

/**
 * The part of push that sign-out needs, kept small and loaded with the app (the rest of push loads
 * later, push.ts): who turned reminders on here, telling the server to forget an address, and
 * forgetting this device.
 */

/** Fired on window when a sync of this device's push has finished (screens showing it read it again). */
export const PUSH_CHANGED = 'gr:push-changed';

const TIMEOUT_MS = 8000;
const OWNER_KEY = 'grw-push-owner';

export function owner(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

export function setOwner(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(OWNER_KEY, userId);
    else localStorage.removeItem(OWNER_KEY);
  } catch {
    // Storage unavailable: the next open treats the device as off, which is safe.
  }
}

export const withTimeout = <T>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> =>
  Promise.race([
    p,
    new Promise<T>((_, reject) => {
      setTimeout(() => {
        reject(new Error('push: no answer'));
      }, ms);
    }),
  ]);

/** Tells the server to forget an address. True when it answered. */
export async function forget(endpoint: string, ms = TIMEOUT_MS): Promise<boolean> {
  try {
    const sb = await supabase();
    const { error } = await withTimeout(
      Promise.resolve(sb.rpc('forget_push_subscription', { endpoint })),
      ms,
    );
    return !error;
  } catch {
    return false;
  }
}

/**
 * On sign-out: the next person on this browser mustn't get these reminders. Quick (at most `ms` for
 * each step) and never queued behind other push work: the browser's subscription goes even if the
 * server can't be told (send-reminders drops subscriptions the push service says are gone).
 */
export async function forgetThisDevice(ms = 3000): Promise<void> {
  setOwner(null);
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const reg = await withTimeout(navigator.serviceWorker.getRegistration(), ms).catch(() => undefined);
  const sub = reg ? await withTimeout(reg.pushManager.getSubscription(), ms).catch(() => null) : null;
  if (!sub) return;
  await forget(sub.endpoint, ms);
  await sub.unsubscribe().catch(() => false);
}
