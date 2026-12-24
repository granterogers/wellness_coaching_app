// Web Push for Edge Functions: jsr:@negrel/webpush (Web Crypto only). See docs/DECISIONS.md (spike).
import {
  ApplicationServer,
  type ExportedVapidKeys,
  importVapidKeys,
  PushMessageError,
  type PushSubscription,
} from 'jsr:@negrel/webpush@0.5.0';

/** Push services reject encrypted bodies over 4,096 bytes (RFC 8030 §7.2 minimum). */
export const MAX_ENCRYPTED_BYTES = 4096;
/** aes128gcm overhead: 86-byte header (16 salt + 4 rs + 1 idlen + 65 key) + 16 tag + 1 delimiter. */
export const MAX_PLAINTEXT_BYTES = MAX_ENCRYPTED_BYTES - 86 - 16 - 1;

export interface ReminderContent {
  title: string;
  body: string;
  /** Absolute URL opened on click. */
  url: string;
  lang: 'en' | 'es';
  tag: string;
  badgeCount?: number;
}

/**
 * One JSON object carrying both the classic fields (read by our service worker) and the
 * Declarative Web Push object (shown directly by Safari 18.4+ without running the worker).
 */
export function buildPushPayload(c: ReminderContent): string {
  const payload = {
    title: c.title,
    body: c.body,
    url: c.url,
    // No count, no badge field: a reminder without one (the reflection) leaves the badge alone.
    ...(c.badgeCount !== undefined ? { badge: c.badgeCount } : {}),
    web_push: 8030,
    notification: { title: c.title, body: c.body, navigate: c.url, lang: c.lang, tag: c.tag },
    ...(c.badgeCount !== undefined ? { app_badge: c.badgeCount } : {}),
  };
  const json = JSON.stringify(payload);
  if (new TextEncoder().encode(json).length > MAX_PLAINTEXT_BYTES) {
    throw new RangeError(`Push payload exceeds ${MAX_PLAINTEXT_BYTES} bytes`);
  }
  return json;
}

/**
 * Push services browsers actually use. Anything else is refused (SSRF guard, rls-auditor #4).
 * The same hosts as the endpoint check on public.push_subscriptions (20270105000000_push.sql).
 */
const PUSH_SERVICE_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];

export function isKnownPushService(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    PUSH_SERVICE_HOSTS.some((re) => re.test(url.hostname))
  );
}

export interface SendOptions {
  /** Tests and the local self-test only: which endpoints may be contacted. */
  allowEndpoint?: (url: URL) => boolean;
  /** Seconds the push service may hold the message for an offline device (default 12 hours). */
  ttl?: number;
}

export const DEFAULT_TTL_S = 60 * 60 * 12;

export interface SendResult {
  ok: boolean;
  /** 404/410: the subscription is dead and must be deleted. */
  gone: boolean;
  status: number;
}

export async function sendPush(
  subscription: PushSubscription,
  payload: string,
  vapid: ExportedVapidKeys,
  contact: string,
  options: SendOptions = {},
): Promise<SendResult> {
  let url: URL;
  try {
    url = new URL(subscription.endpoint);
  } catch {
    throw new TypeError('Push endpoint is not a URL');
  }
  if (!(options.allowEndpoint ?? isKnownPushService)(url)) {
    throw new TypeError('Push endpoint is not a known push service');
  }
  // A fresh application-server key pair per message (RFC 8291 §3.1 recommends per-message keys).
  const server = await ApplicationServer.new({
    contactInformation: contact,
    vapidKeys: await importVapidKeys(vapid),
  });
  try {
    await server.subscribe(subscription).pushTextMessage(payload, {
      ttl: Math.max(0, Math.min(DEFAULT_TTL_S, Math.floor(options.ttl ?? DEFAULT_TTL_S))),
    });
    return { ok: true, gone: false, status: 201 };
  } catch (e) {
    if (e instanceof PushMessageError) {
      const status = e.response.status;
      await e.response.body?.cancel();
      return { ok: false, gone: status === 404 || status === 410, status };
    }
    // Never rethrow the raw error: fetch errors include the endpoint URL, which is a capability for
    // that client's device and must not reach logs (hard rule 9).
    throw new Error(`Push send failed: ${e instanceof Error ? e.name : 'unknown error'}`);
  }
}
