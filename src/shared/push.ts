/**
 * What a reminder's push carries (brief §9) and what the service worker shows for it. The payload
 * has the classic fields and the Declarative Web Push ones (`web_push: 8030`); browsers that show
 * declarative pushes themselves use the latter, the service worker reads either.
 */
export interface PushPayload {
  title?: unknown;
  body?: unknown;
  url?: unknown;
  badge?: unknown;
  notification?: {
    title?: unknown;
    body?: unknown;
    navigate?: unknown;
    lang?: unknown;
    tag?: unknown;
  } | null;
  app_badge?: unknown;
}

export interface ShownNotification {
  title: string;
  body: string;
  lang: string | undefined;
  tag: string | undefined;
  /** Same-origin, always: a push can't send the client anywhere else. */
  url: string;
  badge: number | undefined;
}

const text = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : undefined;

/** Where a tap goes: the payload's page on this origin, else Today. */
export function sameOriginUrl(raw: unknown, origin: string): string {
  const fallback = new URL('/today', origin).href;
  if (typeof raw !== 'string') return fallback;
  try {
    const url = new URL(raw, origin);
    return url.origin === origin ? url.href : fallback;
  } catch {
    return fallback;
  }
}

/** The notification for a push, from whatever it carried (nothing usable: a plain one, to Today). */
export function notificationFor(payload: unknown, origin: string, fallbackTitle: string): ShownNotification {
  const p: PushPayload = payload !== null && typeof payload === 'object' ? payload : {};
  const n = p.notification !== null && typeof p.notification === 'object' ? p.notification : {};
  const badge = [p.app_badge, p.badge].find(
    (b) => typeof b === 'number' && Number.isInteger(b) && b >= 0 && b < 1000,
  );
  return {
    title: text(n.title, 120) ?? text(p.title, 120) ?? fallbackTitle,
    body: text(n.body, 400) ?? text(p.body, 400) ?? '',
    lang: n.lang === 'en' || n.lang === 'es' ? n.lang : undefined,
    tag: text(n.tag, 64),
    url: sameOriginUrl(n.navigate ?? p.url, origin),
    badge: badge as number | undefined,
  };
}

/** A window a tap on a reminder could use: its address, and whether it is in front. */
export interface WindowSeen {
  url: string;
  focused: boolean;
}

/**
 * Which open window a tap on a reminder goes to: one of this app's (the one in front first), or
 * none (open a new one). Windows on other origins are never used.
 */
export function windowForTap(windows: readonly WindowSeen[], origin: string): number | null {
  let pick: number | null = null;
  windows.forEach((w, i) => {
    let same = false;
    try {
      same = new URL(w.url).origin === origin;
    } catch {
      same = false;
    }
    if (same && (pick === null || (w.focused && !(windows[pick]?.focused ?? false)))) pick = i;
  });
  return pick;
}

/** The in-app path a window is asked to go to (same origin only), or null for anything else. */
export function openMessagePath(data: unknown, origin: string): string | null {
  const m = data as { type?: unknown; url?: unknown } | null;
  if (m === null || typeof m !== 'object' || m.type !== 'open' || typeof m.url !== 'string') return null;
  const url = new URL(sameOriginUrl(m.url, origin));
  return url.pathname + url.search + url.hash;
}

/** What the service worker tells open windows when the browser renewed or replaced the subscription. */
export const PUSH_RENEWED = 'gr:push-renewed';

/** Whether a message from the service worker says the subscription was renewed. */
export function isPushRenewed(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === PUSH_RENEWED;
}

/** The address the renewed subscription replaced, from the service worker's message (or null). */
export function renewedFrom(data: unknown): string | null {
  if (!isPushRenewed(data)) return null;
  const old = (data as { old?: unknown }).old;
  return typeof old === 'string' && old.startsWith('https://') ? old : null;
}

/** A public VAPID key (base64url, an uncompressed P-256 point) as bytes, or null if it isn't one. */
export function vapidKeyBytes(text: string | undefined): ArrayBuffer | null {
  if (!text || !/^B[A-Za-z0-9_-]{86}$/.test(text)) return null;
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}

interface SubscriptionSeen {
  endpoint?: string;
  options: { applicationServerKey: ArrayBuffer | null };
}

/**
 * `pushsubscriptionchange`: the browser renewed the subscription (`renewed` is the new one) or
 * dropped it (`renewed` null). A dropped one is replaced, with the app's own key (`appKey`, so a
 * rotated key is picked up) or else the old one's, so reminders keep coming once a window saves it
 * (the service worker can't: saving needs the person signed in). True when there is a subscription
 * for a window to save.
 */
export async function renewPushSubscription(
  manager: { subscribe(options: PushSubscriptionOptionsInit): Promise<unknown> },
  old: SubscriptionSeen | null,
  renewed: unknown,
  appKey: ArrayBuffer | null = null,
): Promise<boolean> {
  if (renewed) return true;
  const key = appKey ?? old?.options.applicationServerKey;
  // Nothing to go on: the next open with reminders on subscribes again (syncPush).
  if (!key) return false;
  try {
    await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    return true;
  } catch {
    return false;
  }
}

/**
 * The service worker's whole answer to `pushsubscriptionchange`: renew, then tell every window,
 * controlled or not, naming the address replaced so the server can forget it once the new one is saved.
 */
export async function onSubscriptionChange(
  deps: {
    manager: { subscribe(options: PushSubscriptionOptionsInit): Promise<unknown> };
    windows(): Promise<readonly { postMessage(message: unknown): void }[]>;
  },
  old: SubscriptionSeen | null,
  renewed: unknown,
  appKey: ArrayBuffer | null,
): Promise<void> {
  if (!(await renewPushSubscription(deps.manager, old, renewed, appKey))) return;
  const message = { type: PUSH_RENEWED, old: old?.endpoint ?? null };
  for (const client of await deps.windows()) client.postMessage(message);
}
