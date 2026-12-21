import { supabase } from './supabase';

/**
 * Web push on this device (brief §9): whether reminders can show here, and turning them on or off.
 * The subscription lives in the browser and is saved for the signed-in person through an RPC
 * (`save_push_subscription`); the server sends to it. Capacitor gets its own adapter later.
 *
 * - unsupported: this browser can't show web push (or the app has no push key configured);
 * - install-first: iPhone and iPad show push only in the app added to the Home Screen;
 * - blocked: the person said no in the browser (only browser settings can change that);
 * - off / on: whether this browser has a subscription.
 */
export type PushState = 'unsupported' | 'install-first' | 'blocked' | 'off' | 'on';

const TIMEOUT_MS = 8000;

/** The app's public VAPID key (base64url), or null when the build has none. */
export function vapidKey(): string | null {
  const key = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  return key && /^[A-Za-z0-9_-]{86,88}$/.test(key) ? key : null;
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

const withTimeout = <T>(p: Promise<T>): Promise<T> =>
  Promise.race([
    p,
    new Promise<T>((_, reject) => {
      setTimeout(() => {
        reject(new Error('push: no answer'));
      }, TIMEOUT_MS);
    }),
  ]);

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
  return used === null || base64url(used) === key.replace(/=+$/, '');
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

/** Saves the subscription for the signed-in person. True when the server has it. */
async function save(sub: PushSubscription): Promise<boolean> {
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
    return !error;
  } catch {
    return false;
  }
}

/** Where reminders stand on this device. */
export async function pushState(): Promise<PushState> {
  if (appleTab()) return 'install-first';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  return (await subscription()) ? 'on' : 'off';
}

/**
 * Turns reminders on here. Call it from a tap: the browser asks for permission only then.
 * 'failed': no service worker, the push service or the server didn't answer (nothing is left
 * half done: a subscription the server didn't save is undone).
 */
export async function turnOnPush(): Promise<'on' | 'blocked' | 'failed'> {
  if (!('Notification' in window)) return 'failed';
  const permission = await Notification.requestPermission().catch(() => 'default');
  if (permission === 'denied') return 'blocked';
  if (permission !== 'granted' || !supported()) return 'failed';
  const reg = await activeRegistration();
  const key = vapidKey();
  if (!reg || !key) return 'failed';
  try {
    const sub = await subscribe(reg, key);
    if (await save(sub)) return 'on';
    await sub.unsubscribe().catch(() => false);
    return 'failed';
  } catch {
    return 'failed';
  }
}

/** This browser's subscription with the current key: the existing one, or a new one. */
async function subscribe(reg: ServiceWorkerRegistration, key: string): Promise<PushSubscription> {
  const existing = await reg.pushManager.getSubscription();
  if (existing && madeWithKey(existing, key)) return existing;
  if (existing) await existing.unsubscribe().catch(() => false);
  return withTimeout(
    reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64url(key) }),
  );
}

/** Turns reminders off here: the server forgets this browser, then the browser drops it. */
export async function turnOffPush(): Promise<boolean> {
  const sub = await subscription();
  if (!sub) return true;
  try {
    const sb = await supabase();
    const { error } = await withTimeout(
      Promise.resolve(sb.rpc('forget_push_subscription', { endpoint: sub.endpoint })),
    );
    if (error) return false;
  } catch {
    return false;
  }
  await sub.unsubscribe().catch(() => false);
  return true;
}

/**
 * On sign-out: the next person on this browser mustn't get these reminders. Best effort and quick
 * (the browser's subscription goes even if the server can't be told; send-reminders drops
 * subscriptions the push service says are gone).
 */
export async function forgetThisDevice(): Promise<void> {
  const sub = await subscription();
  if (!sub) return;
  try {
    const sb = await supabase();
    await withTimeout(Promise.resolve(sb.rpc('forget_push_subscription', { endpoint: sub.endpoint })));
  } catch {
    // Offline or no answer: the unsubscribe below still stops reminders here.
  }
  await sub.unsubscribe().catch(() => false);
}

/**
 * Opening the app with reminders on saves the subscription again: the browser may have renewed it,
 * another account may have saved it in between, or the app's key changed (then it subscribes
 * afresh). Quiet; once per person per page load, counted only once the server has it.
 */
let syncedFor: string | null = null;
export async function syncPush(userId: string | null): Promise<void> {
  if (!userId || syncedFor === userId || !supported() || Notification.permission !== 'granted') return;
  const reg = await registration();
  const key = vapidKey();
  const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  if (!reg || !key || !sub) return;
  try {
    if (await save(madeWithKey(sub, key) ? sub : await subscribe(reg, key))) syncedFor = userId;
  } catch {
    // Offline or no answer: the next open tries again.
  }
}
