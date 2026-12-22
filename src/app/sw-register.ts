import { registerSW } from 'virtual:pwa-register';
import { openMessagePath } from '@/shared/push';
import { announceUpdate, newVersionInControl, takeOver, tookOver } from './update';

/**
 * Registers the service worker with a "fresh version" prompt (src/app/UpdatePrompt.tsx). A tap on
 * a reminder asks an open window to go to its page (`navigate`, same origin only); the app badge
 * clears whenever the app is in front.
 */
export function registerServiceWorker(navigate: (path: string) => void = () => undefined): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  navigator.serviceWorker.addEventListener('controllerchange', tookOver);
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent<unknown>) => {
    const path = openMessagePath(event.data, location.origin);
    if (path !== null) navigate(path);
  });
  const clearBadge = () => {
    if (document.visibilityState === 'visible' && 'clearAppBadge' in navigator)
      void navigator.clearAppBadge().catch(() => undefined);
  };
  clearBadge();
  document.addEventListener('visibilitychange', clearBadge);
  const updateSW = registerSW({
    onNeedRefresh() {
      announceUpdate(() => {
        takeOver(() => void updateSW(true));
      });
    },
    // In place of the plugin's own reload, which reloaded every window that had shown the prompt.
    onNeedReload() {
      newVersionInControl();
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void registration.update();
      });
    },
  });
}
