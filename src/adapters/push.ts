import { supabase } from './supabase';
import { isPushRenewed, renewedFrom } from '@/shared/push';
import { forget, owner, PUSH_CHANGED, setOwner, withTimeout } from './push-device';

export { forgetThisDevice } from './push-device';

/**
 * Web push on this device (brief §9): whether reminders can show here, and turning them on or off.
 * The subscription lives in the browser and is saved for the signed-in person through an RPC
 * (`save_push_subscription`); the server sends to it. Capacitor gets its own adapter later.
 *
 * - unsupported: this browser can't show web push (or the app has no push key configured);
 * - install-first: iPhone and iPad show push only in the app added to the Home Screen;
 * - blocked: the person said no in the browser (only browser settings can change that);
 * - off / on: whether this browser has a subscription that the signed-in person turned on.
 *
 * Every operation here runs one at a time (a state read waits for a sync that is re-subscribing), and
 * the device remembers who turned reminders on (`grw-push-owner`): a subscription left by someone
 * else (who left without signing out) is dropped on the next open, never inherited.
 */
export type PushState = 'unsupported' | 'install-first' | 'blocked' | 'off' | 'on';

/** Who this page last saved the subscription for (a sync after that is not needed). */
let syncedFor: string | null = null;

let chain: Promise<unknown> = Promise.resolve();
/** Runs `task` after every earlier push operation on this page has finished. */
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.catch(() => undefined);
  return run;
}

/** The app's public VAPID key (base64url, an uncompressed P-256 point), or null when the build has none. */
export function vapidKey(): string | null {
  const key = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  return key && /^B[A-Za-z0-9_-]{86}$/.test(key) ? key : null;
}

function supported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    vapidKey() !== null
  );
}

/** An iPhone or iPad Safari tab, where push needs the Home Screen app first. */
function appleTab(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  const apple =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return apple && nav.standalone !== true;
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  return navigator.serviceWorker.getRegistration().catch(() => undefined);
}

/**
 * A registration whose worker is active (subscribing needs one): on an installed app's first
 * launch the worker may still be installing, so wait for it, briefly. None at all: undefined.
 */
async function activeRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  const reg = await registration();
  if (!reg || reg.active) return reg;
  return withTimeout(navigator.serviceWorker.ready).catch(() => undefined);
}

/** Whether a subscription was made with the app's current key (a rotated key needs a new one). */
function madeWithKey(sub: PushSubscription, key: string): boolean {
  const used = sub.options.applicationServerKey;
  return used === null || base64url(used) === key;
}

async function subscription(): Promise<PushSubscription | null> {
  const reg = await registration();
  return reg ? reg.pushManager.getSubscription().catch(() => null) : null;
}

function base64url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  let text = '';
  for (const byte of new Uint8Array(buffer)) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Saves the subscription for the signed-in person. 'refused': the server won't take this address
 * (a push service it doesn't know), so trying again won't help.
 */
async function save(sub: PushSubscription): Promise<'saved' | 'refused' | 'failed'> {
  try {
    const sb = await supabase();
    const { error } = await withTimeout(
      Promise.resolve(
        sb.rpc('save_push_subscription', {
          endpoint: sub.endpoint,
          p256dh: base64url(sub.getKey('p256dh')),
          auth_secret: base64url(sub.getKey('auth')),
        }),
      ),
    );
    if (!error) return 'saved';
    return error.code === '23514' ? 'refused' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Where reminders stand on this device for `userId` (the signed-in person). */
export function pushState(userId: string | null): Promise<PushState> {
  return serial(async () => {
    if (appleTab()) return 'install-first';
    if (!supported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'blocked';
    if (Notification.permission !== 'granted' || !userId || owner() !== userId) return 'off';
    return (await subscription()) ? 'on' : 'off';
  });
}

/**
 * Turns reminders on here for `userId`. Call it from a tap: the browser asks for permission only
 * then. 'failed': no service worker, the push service or the server didn't answer; 'unsupported':
 * the server won't take this browser's push service. Nothing is left half done: a subscription the
 * server didn't save is undone.
 */
export async function turnOnPush(
  userId: string | null,
): Promise<'on' | 'blocked' | 'failed' | 'unsupported'> {
  if (!('Notification' in window) || !userId) return 'failed';
  // Asked outside the queue: a prompt left open must not hold up anything else (sign-out above all).
  const permission = await Notification.requestPermission().catch(() => 'default');
  if (permission === 'denied') return 'blocked';
  if (permission !== 'granted' || !supported()) return 'failed';
  return serial(async () => {
    const reg = await activeRegistration();
    const key = vapidKey();
    if (!reg || !key) return 'failed';
    try {
      const sub = await subscribe(reg, key);
      const saved = await save(sub);
      if (saved === 'saved') {
        setOwner(userId);
        syncedFor = userId;
        return 'on';
      }
      await sub.unsubscribe().catch(() => false);
      return saved === 'refused' ? 'unsupported' : 'failed';
    } catch {
      return 'failed';
    }
  });
}

/**
 * This browser's subscription with the current key: the existing one, or a new one (the old one is
 * forgotten on the server first, best effort, so it doesn't hold one of the ten places).
 */
async function subscribe(reg: ServiceWorkerRegistration, key: string): Promise<PushSubscription> {
  const existing = await reg.pushManager.getSubscription();
  if (existing && madeWithKey(existing, key)) return existing;
  if (existing) {
    await forget(existing.endpoint);
    await existing.unsubscribe().catch(() => false);
  }
  return withTimeout(
    reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64url(key) }),
  );
}

/** Turns reminders off here: the server forgets this browser, then the browser drops it. */
export function turnOffPush(): Promise<boolean> {
  return serial(async () => {
    const sub = await subscription();
    if (sub) {
      if (!(await forget(sub.endpoint))) return false;
      await sub.unsubscribe().catch(() => false);
    }
    setOwner(null);
    return true;
  });
}

/**
 * A message from the service worker saying it renewed the subscription (`pushsubscriptionchange`):
 * save it again now, even if this page saved one already. Any other message: nothing.
 */
export function resyncIfRenewed(message: unknown, userId: string | null): Promise<void> {
  if (!isPushRenewed(message)) return Promise.resolve();
  return syncPush(userId, { replaced: renewedFrom(message) });
}

/**
 * Opening the app with reminders on saves the subscription again: the browser may have renewed it,
 * another account may have saved it in between, or the app's key changed (then it subscribes
 * afresh; or the browser dropped it, and then it subscribes again for the person who turned it on:
 * permission is already given, so nothing asks). A subscription someone else turned on here is dropped
 * instead. Quiet; once per person per page load, counted only once the server has it. `renewal`: the
 * service worker renewed it, so it is saved again even if this page saved one already (decided in
 * turn, so a renewal during the first save isn't lost), and the address it replaced is forgotten once
 * the new one is saved.
 */
export function syncPush(userId: string | null, renewal?: { replaced: string | null }): Promise<void> {
  return serial(async () => {
    if (
      !userId ||
      (!renewal && syncedFor === userId) ||
      !supported() ||
      Notification.permission !== 'granted'
    )
      return;
    const reg = await registration();
    const key = vapidKey();
    const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
    if (!reg || !key) return;
    const mine = owner() === userId;
    if (!sub && !mine) return;
    if (sub && !mine) {
      // Not this person's: the browser drops it (the push service then tells the server it's gone).
      await sub.unsubscribe().catch(() => false);
      return;
    }
    try {
      const now = sub && madeWithKey(sub, key) ? sub : await subscribe(reg, key);
      if ((await save(now)) !== 'saved') return;
      syncedFor = userId;
      if (renewal?.replaced && renewal.replaced !== now.endpoint) await forget(renewal.replaced);
    } catch {
      // Offline or no answer: the next open tries again.
    }
  }).finally(() => {
    // Anything showing this device's state reads it again (a sync may have re-subscribed or dropped it).
    window.dispatchEvent(new Event(PUSH_CHANGED));
  });
}
