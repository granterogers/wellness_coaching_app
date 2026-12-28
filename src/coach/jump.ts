import { useEffect } from 'react';

/** How long a page may take to draw the part an address names (its data arrives first). */
export const JUMP_WAIT_MS = 4000;
/** How long the part is kept in view while what's above it loads, unless the coach moves first. */
export const SETTLE_MS = 2500;
/** Anything the coach does with the page: from then on it is theirs, and nothing moves or takes focus. */
const INPUTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/** The coach bar's lower edge: a heading scrolled to sits just below it, never under it. */
function barBottom(): number {
  return document.querySelector('.coach-bar')?.getBoundingClientRect().bottom ?? 0;
}

/** Scrolls so the target's top sits just under the coach bar (however many rows the bar wraps to). */
function place(target: HTMLElement): void {
  target.scrollIntoView({ block: 'start' });
  const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--space-2')) || 0;
  const off = target.getBoundingClientRect().top - (barBottom() + gap);
  if (Math.abs(off) > 1) scrollBy(0, off);
}

/** Whether the coach has already put focus somewhere of their own (a field, a button). */
function focusTaken(): boolean {
  const active = document.activeElement;
  return !!active && active !== document.body && !active.matches('h1');
}

/**
 * Brings the part of a page that the address names into view and puts focus on its heading, so a
 * link can open the coach straight at it (a client's sessions, the invite form). It waits for the
 * part to be drawn, up to JUMP_WAIT_MS, then keeps it in place for SETTLE_MS while the parts above it
 * load. The coach scrolling, tapping or typing at any point ends it: nothing moves or takes focus
 * after that. A part that never appears (not shared, nothing to list) leaves the page as it opened.
 */
export function jumpTo(selector: string, wait = JUMP_WAIT_MS): () => void {
  let frame = 0;
  let observer: MutationObserver | null = null;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const stop = () => {
    observer?.disconnect();
    observer = null;
    cancelAnimationFrame(frame);
    for (const t of timers) clearTimeout(t);
    for (const name of INPUTS) removeEventListener(name, stop, true);
  };
  for (const name of INPUTS) addEventListener(name, stop, { capture: true, passive: true });

  // Kept in place while what's above it loads: its position is watched, not the page's size, as a
  // column can grow above it without the page growing.
  const hold = (target: HTMLElement) => {
    const settleUntil = performance.now() + SETTLE_MS;
    let last = target.getBoundingClientRect().top;
    const check = () => {
      if (performance.now() >= settleUntil) {
        stop();
        return;
      }
      const top = target.getBoundingClientRect().top;
      if (Math.abs(top - last) > 1) place(target);
      last = target.getBoundingClientRect().top;
      frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
    timers.push(setTimeout(stop, SETTLE_MS));
  };

  const go = (): boolean => {
    const part = document.querySelector<HTMLElement>(selector);
    if (!part) return false;
    observer?.disconnect();
    observer = null;
    if (focusTaken()) {
      stop();
      return true;
    }
    const heading = part.matches('h1, h2, h3') ? part : part.querySelector<HTMLElement>('h2, h3');
    const target = heading ?? part;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    place(target);
    target.focus({ preventScroll: true });
    hold(target);
    return true;
  };

  if (!go()) {
    observer = new MutationObserver(() => {
      go();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    timers.push(setTimeout(stop, wait));
  }
  return stop;
}

/** jumpTo as an effect: once `ready`, and again when the address changes. */
export function useJumpTo(selector: string | undefined, ready = true): void {
  useEffect(() => {
    if (!selector || !ready) return;
    return jumpTo(selector);
  }, [selector, ready]);
}
