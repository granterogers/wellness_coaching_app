/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import type { WorkboxPlugin } from 'workbox-core';
import {
  notificationFor,
  onSubscriptionChange,
  sameOriginUrl,
  vapidKeyBytes,
  windowForTap,
} from './shared/push';

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// SPA navigations fall back to the app shell; Supabase functions are never intercepted, nor the
// guide film's files (public/films), so a film opened in a tab of its own is the file, not the app.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/functions\//, /^\/films\//] }),
);

registerRoute(
  ({ request, url }) =>
    url.origin === self.location.origin &&
    // The guide film's poster (public/films) is replaced in place on a re-render: it keeps to its
    // own day-long cache (scripts/headers.ts), never this one's 60 days.
    !url.pathname.startsWith('/films/') &&
    (request.destination === 'font' || request.destination === 'image'),
  new CacheFirst({
    cacheName: 'static-media',
    // Cast: workbox's types predate exactOptionalPropertyTypes.
    plugins: [new ExpirationPlugin({ maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 60 }) as WorkboxPlugin],
  }),
);

self.addEventListener('message', (event) => {
  // Only this app's own pages may ask (the browser sends nothing cross-origin here, but check).
  if (event.origin !== self.location.origin) return;
  if ((event.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});

// Reminders (brief §9): show the push (browsers that show declarative pushes themselves may never
// call this), set the app badge where the browser has one, and open the app on a tap.
self.addEventListener('push', (event) => {
  let payload: unknown = null;
  try {
    payload = event.data?.json() ?? null;
  } catch {
    payload = null;
  }
  const shown = notificationFor(payload, self.location.origin, 'GR Wellness');
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(shown.title, {
        body: shown.body,
        ...(shown.lang ? { lang: shown.lang } : {}),
        ...(shown.tag ? { tag: shown.tag } : {}),
        icon: '/icon-192.png',
        data: { url: shown.url },
      }),
      shown.badge !== undefined && 'setAppBadge' in self.navigator
        ? self.navigator.setAppBadge(shown.badge).catch(() => undefined)
        : undefined,
    ]),
  );
});

// The browser renewed or dropped the subscription (it can do either at any time): a dropped one is
// replaced with the app's key, and open windows save it at once; with none open, the next open does
// (ClientShell's sync), as saving needs the person signed in.
interface PushSubscriptionChange extends ExtendableEvent {
  readonly oldSubscription: PushSubscription | null;
  readonly newSubscription: PushSubscription | null;
}
self.addEventListener('pushsubscriptionchange', (event: Event) => {
  const change = event as PushSubscriptionChange;
  change.waitUntil(
    (async () => {
      await onSubscriptionChange(
        {
          manager: self.registration.pushManager,
          windows: () => self.clients.matchAll({ type: 'window', includeUncontrolled: true }),
        },
        change.oldSubscription,
        change.newSubscription,
        vapidKeyBytes(import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined),
      );
    })().catch(() => undefined),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = sameOriginUrl((event.notification.data as { url?: unknown } | null)?.url, self.location.origin);
  event.waitUntil(
    (async () => {
      // The badge is cleared by the page once it is in front (sw-register.ts), not here: clearing it
      // and then focusing a window crashed the page in Chromium.
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const at = windowForTap(windows, self.location.origin);
      const open = at === null ? undefined : windows[at];
      if (open) {
        // The app routes there itself (no reload: a note being typed stays), even before this
        // worker controls the page; it goes there even if the browser won't bring it forward.
        await open.focus().catch(() => undefined);
        open.postMessage({ type: 'open', url });
        return;
      }
      await self.clients.openWindow(url).catch(() => null);
    })(),
  );
});
