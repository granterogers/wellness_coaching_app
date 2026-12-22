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
