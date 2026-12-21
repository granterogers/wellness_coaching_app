import { registerSW } from 'virtual:pwa-register';
import { sameOriginUrl } from '@/shared/push';

/**
 * Registers the service worker with a "fresh version" prompt (wired to a toast in Phase 2). A tap on
 * a reminder asks an open window to go to its page (`navigate`, same origin only); the app badge
 * clears whenever the app is in front.
 */
export function registerServiceWorker(navigate: (path: string) => void = () => undefined): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent<unknown>) => {
    const data = event.data as { type?: unknown; url?: unknown } | null;
    if (data?.type !== 'open' || typeof data.url !== 'string') return;
    const url = new URL(sameOriginUrl(data.url, location.origin));
    navigate(url.pathname + url.search + url.hash);
  });
  const clearBadge = () => {
    if (document.visibilityState === 'visible' && 'clearAppBadge' in navigator)
      void navigator.clearAppBadge().catch(() => undefined);
  };
  clearBadge();
  document.addEventListener('visibilitychange', clearBadge);
  const updateSW = registerSW({
    onNeedRefresh() {
      window.dispatchEvent(new CustomEvent('gr:update-ready', { detail: { apply: () => updateSW(true) } }));
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void registration.update();
      });
    },
  });
}
