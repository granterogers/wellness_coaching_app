import { createElement, use, type ComponentType } from 'react';

/**
 * The screens that load when first opened rather than with the app (src/app/routes.tsx). Shared so
 * the shell can fetch them while the app is idle: once fetched, a tab opens offline even before the
 * service worker has saved the app (a first visit), and without a wait on a slow connection.
 */
export const loadWeek = () => import('./Week');
export const loadProgress = () => import('./Progress');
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
  '/progress': () => import('./progress/data').then((m) => m.prefetchProgress()),
  '/sessions': () => import('./sessions/data').then((m) => m.prefetchSessions()),
};

/** How long a tap on a tab waits for that tab's data before it opens anyway (then on a skeleton). */
export const TAB_DATA_WAIT_MS = 150;

export function preloadTabs(): void {
  const load = () => {
    // The screens' own loaders, so a tap after this renders the screen at once (tabCodeReady).
    void Promise.all(Object.values(screens).map((screen) => screen.ready()));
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

/**
 * A tab's screen, loaded once and then rendered straight from the loaded module. Unlike React's
 * `lazy` (which suspends at least once even when the code is already here) or the router's `lazy`
 * (which opens a first visit after an await, outside the tap's transition), a tap that waited for
 * `tabCodeReady` renders the new screen in the same commit, so it carries the tap's slide. Opening
 * the address directly suspends on the shell's Suspense until the code arrives; code that fails to
 * load throws to RouteError, whose Try again reloads the page.
 */
function tabScreen<M>(load: () => Promise<M>, pick: (module: M) => ComponentType) {
  let loaded: { module: M } | { error: unknown } | undefined;
  let pending: Promise<void> | undefined;
  const ready = () =>
    (pending ??= load().then(
      (module) => {
        loaded = { module };
      },
      (error: unknown) => {
        loaded = { error };
      },
    ));
  function TabScreen() {
    if (!loaded) use(ready());
    if (loaded && 'module' in loaded) return createElement(pick(loaded.module));
    throw loaded ? loaded.error : new Error('tab screen not loaded');
  }
  return { Screen: TabScreen, ready };
}

const screens = {
  '/week': tabScreen(loadWeek, (m) => m.Week),
  '/progress': tabScreen(loadProgress, (m) => m.Progress),
  '/sessions': tabScreen(loadSessions, (m) => m.Sessions),
  '/me': tabScreen(loadMe, (m) => m.Me),
};
export const WeekScreen = screens['/week'].Screen;
export const ProgressScreen = screens['/progress'].Screen;
export const SessionsScreen = screens['/sessions'].Screen;
export const MeScreen = screens['/me'].Screen;

/**
 * Settles once the tab's screen code has loaded (at once once the idle preload has fetched it) or
 * failed; never rejects, and has no time limit (the screen can't open without its code anyway). The
 * last screen stays while it loads.
 */
export function tabCodeReady(path: string): Promise<void> {
  return path in screens ? screens[path as keyof typeof screens].ready() : Promise.resolve();
}
