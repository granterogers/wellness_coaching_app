/**
 * The screens that load when first opened rather than with the app (src/app/routes.tsx). Shared so
 * the shell can fetch them while the app is idle: once fetched, a tab opens offline even before the
 * service worker has saved the app (a first visit), and without a wait on a slow connection.
 */
export const loadWeek = () => import('./Week');
export const loadSessions = () => import('./Sessions');
export const loadMe = () => import('./Me');

export function preloadTabs(): void {
  const load = () => {
    void Promise.all([loadWeek(), loadSessions(), loadMe()]).catch(() => undefined);
  };
  if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 2000 });
  else setTimeout(load, 1000);
}
