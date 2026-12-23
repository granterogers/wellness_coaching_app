/**
 * The screens that load when first opened rather than with the app (src/app/routes.tsx). Shared so
 * the shell can fetch them while the app is idle: once fetched, a tab opens offline even before the
 * service worker has saved the app (a first visit), and without a wait on a slow connection.
 */
export const loadWeek = () => import('./Week');
export const loadSessions = () => import('./Sessions');
export const loadMe = () => import('./Me');

/**
 * Each tab's data, fetched from the finger's first contact with the tab (a tap's click comes up to
 * a few hundred ms later), so it opens on its data rather than a skeleton. Only then, never while
 * idle: the same reads the screen makes on opening, a moment earlier, and nothing for a tab not
 * chosen. Me's data is the shell's own.
 */
const prefetch: Record<string, () => Promise<void>> = {
  '/week': () => import('./week/data').then((m) => m.prefetchWeek()),
  '/sessions': () => import('./sessions/data').then((m) => m.prefetchSessions()),
};

/** How long a tap on a tab waits for that tab's data before it opens anyway (then on a skeleton). */
export const TAB_DATA_WAIT_MS = 150;

export function preloadTabs(): void {
  const load = () => {
    void Promise.all([loadWeek(), loadSessions(), loadMe()]).catch(() => undefined);
  };
  if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 2000 });
  else setTimeout(load, 1000);
}

/** Starts fetching the tab's data (a finger or the mouse is down on it); never rejects. */
export function prefetchTab(path: string): void {
  void prefetch[path]?.().catch(() => undefined);
}

/**
 * Settles once the tab at `path` has its data (from the cache, at once), or after
 * TAB_DATA_WAIT_MS, whichever comes first; never rejects.
 */
export function tabDataReady(path: string): Promise<void> {
  const fetch = prefetch[path];
  if (!fetch) return Promise.resolve();
  return Promise.race([
    fetch().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, TAB_DATA_WAIT_MS)),
  ]);
}
