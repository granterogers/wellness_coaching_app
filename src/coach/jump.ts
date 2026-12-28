import { useEffect } from 'react';

/** How long a page may take to draw the part an address names (its data arrives first). */
export const JUMP_WAIT_MS = 4000;
/** How long the part is kept in view while what's above it loads, unless the coach moves first. */
export const SETTLE_MS = 2500;

/** Keeps `target` at the top while the page above it grows; the coach scrolling or typing ends it. */
function holdInView(target: HTMLElement): () => void {
  const grown = new ResizeObserver(() => {
    target.scrollIntoView({ block: 'start' });
  });
  const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const timer = setTimeout(release, SETTLE_MS);
  function release() {
    grown.disconnect();
    clearTimeout(timer);
    for (const name of inputs) removeEventListener(name, release, true);
  }
  grown.observe(document.body);
  for (const name of inputs) addEventListener(name, release, { capture: true, passive: true });
  return release;
}

/**
 * Brings the part of a page that the address names into view and puts focus on its heading, so a
 * link can open the coach straight at it (a client's sessions, the invite form). It waits for the
 * part to be drawn, up to JUMP_WAIT_MS; one that never appears (not shared, nothing to list) leaves
 * the page as it opened.
 */
export function jumpTo(selector: string, wait = JUMP_WAIT_MS): () => void {
  let release: () => void = () => undefined;
  const go = (): boolean => {
    const part = document.querySelector<HTMLElement>(selector);
    if (!part) return false;
    const heading = part.matches('h1, h2, h3') ? part : part.querySelector<HTMLElement>('h2, h3');
    const target = heading ?? part;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.scrollIntoView({ block: 'start' });
    target.focus({ preventScroll: true });
    release = holdInView(target);
    return true;
  };
  if (go())
    return () => {
      release();
    };
  const watch = new MutationObserver(() => {
    if (go()) stop();
  });
  const timer = setTimeout(stop, wait);
  function stop() {
    watch.disconnect();
    clearTimeout(timer);
  }
  watch.observe(document.body, { childList: true, subtree: true });
  return () => {
    stop();
    release();
  };
}

/** jumpTo as an effect: once `ready`, and again when the address changes. */
export function useJumpTo(selector: string | undefined, ready = true): void {
  useEffect(() => {
    if (!selector || !ready) return;
    return jumpTo(selector);
  }, [selector, ready]);
}
