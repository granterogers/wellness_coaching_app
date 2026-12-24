/**
 * The waiting version, if any: the service worker registration announces it here, and the update
 * prompt reads it on mount and hears of later ones, so an announcement before React mounts isn't lost.
 */
let pending: (() => void) | null = null;

export const UPDATE_READY = 'gr:update-ready';

export function announceUpdate(apply: () => void): void {
  pending = apply;
  window.dispatchEvent(new Event(UPDATE_READY));
}

export function pendingUpdate(): (() => void) | null {
  return pending;
}

/** How long the new version may take to take over before the page reloads anyway. */
export const TAKEOVER_MS = 3000;

let fallback: ReturnType<typeof setTimeout> | undefined;
/** Refresh was tapped in this window. */
let applying = false;
let reloading = false;
/** A newer version controls this window while it still runs the old code. */
let stale = false;
/**
 * Refresh was tapped in this tab (sessionStorage: this tab only), kept briefly so it survives the
 * fallback reload: the takeover may only come after it.
 */
const TAPPED = 'gr:refresh-tapped';
const TAPPED_FOR_MS = 30_000;

function tappedHere(): boolean {
  try {
    const at = Number(sessionStorage.getItem(TAPPED));
    return Number.isFinite(at) && at > 0 && Date.now() - at < TAPPED_FOR_MS;
  } catch {
    return false;
  }
}

/**
 * Asks the waiting version to take over (the page reloads when it does), and reloads after
 * `TAKEOVER_MS` if it hasn't: Chromium can hold the takeover while this page keeps the old version
 * busy, and a reload lets it go (seen in e2e/update.spec.ts, about one run in twenty). One fallback
 * at a time; `tookOver` cancels it. Writes already saved on the device are kept across the reload.
 */
export function takeOver(
  skipWaiting: () => void,
  reload: () => void = () => {
    location.reload();
  },
): void {
  applying = true;
  try {
    sessionStorage.setItem(TAPPED, String(Date.now()));
  } catch {
    // Private mode without storage: the fallback reload then offers Refresh again.
  }
  clearTimeout(fallback);
  fallback = setTimeout(reload, TAKEOVER_MS);
  skipWaiting();
}

/** The new version took over (its own reload is under way): no fallback reload on top of it. */
export function tookOver(): void {
  clearTimeout(fallback);
  fallback = undefined;
}

/**
 * A new version took control of this window (vite-plugin-pwa's `onNeedReload`). The window where
 * Refresh was tapped reloads into it, once. Any other window of the app keeps what is on screen (a
 * reflection being written, say) and offers Refresh again, which now just reloads: before, every
 * window that had shown the prompt reloaded at once.
 */
export function newVersionInControl(
  reload: () => void = () => {
    location.reload();
  },
): void {
  if (!applying && !tappedHere()) {
    stale = true;
    announceUpdate(reload);
    return;
  }
  // The plugin adds a listener each time it announces a version (twice for one found by another
  // window), so this may be called more than once: reload once.
  if (reloading) return;
  reloading = true;
  try {
    sessionStorage.removeItem(TAPPED);
  } catch {
    // Nothing to clear.
  }
  reload();
}

/** The router's parts `fullLoadWhenStale` uses. */
export interface Navigable {
  state: { location: { key: string }; navigation: { location?: object | undefined } };
  subscribe(listener: (state: Navigable['state']) => void): unknown;
  createHref(location: never): string;
}

/**
 * Once a newer version controls this window, the next move within the app is a full page load: the
 * old code may no longer find its own screens (the new version's files replace them), and a full load
 * brings the new code. What is on screen until then is left alone.
 */
export function fullLoadWhenStale(
  router: Navigable,
  assign: (href: string) => void = (href) => {
    location.assign(href);
  },
): void {
  let at = router.state.location.key;
  router.subscribe((state) => {
    const to = state.navigation.location ?? (state.location.key !== at ? state.location : undefined);
    at = state.location.key;
    if (to && stale) assign(router.createHref(to as never));
  });
}
