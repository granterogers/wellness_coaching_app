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
  if (!applying) {
    announceUpdate(reload);
    return;
  }
  if (reloading) return; // the plugin listens once per version announced
  reloading = true;
  reload();
}
