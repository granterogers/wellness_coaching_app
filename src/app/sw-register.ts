import { registerSW } from 'virtual:pwa-register';

/** Registers the service worker with a "fresh version" prompt (wired to a toast in Phase 2). */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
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
