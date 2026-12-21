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
