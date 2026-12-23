/**
 * Press feedback for every tappable thing (DECISIONS 2026-12-23, "Touch"). On the pointer's first
 * contact the element under it gets `data-pressed`, and the stylesheet sinks it (scale only) in
 * `--dur-instant`; on release it springs back on `--ease-release`. This replaces relying on
 * `:active` alone, which iOS Safari applies late or not at all to a touch, so a tap there showed
 * nothing until the next screen came. A press that turns into a scroll or a drag (the pointer
 * travels more than PRESS_MOVE px, or the browser takes the gesture over to pan) lets go at once. Nothing here waits on anything: it only marks what the finger is on.
 */

/** What can be pressed: links, buttons, tabs, the labels round segments and day toggles, and anything marked `.press`. */
export const PRESSABLE = [
  'button',
  'a[href]',
  '[role="button"]',
  '[role="tab"]',
  '[role="radio"]',
  '[role="option"]',
  'summary',
  '.segment',
  '.programme-day',
  '.press',
].join(', ');

/** CSS px a press may travel before it counts as a scroll or a drag. */
export const PRESS_MOVE = 10;

function pressable(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest<HTMLElement>(PRESSABLE);
  if (!el) return null;
  if (el.matches(':disabled, [aria-disabled="true"]')) return null;
  return el;
}

/**
 * Listens on `root` (the document) and returns a function that stops listening. Safe to call
 * more than once: each call adds its own listeners.
 */
export function installPress(root: Document = document): () => void {
  let pressed: HTMLElement | null = null;
  let pointer = -1;
  let startX = 0;
  let startY = 0;

  const release = () => {
    if (pressed) pressed.removeAttribute('data-pressed');
    pressed = null;
    pointer = -1;
  };
  const onDown = (e: PointerEvent) => {
    if (!e.isPrimary || e.button > 0) return;
    release();
    const el = pressable(e.target);
    if (!el) return;
    pressed = el;
    pointer = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    el.setAttribute('data-pressed', '');
  };
  const onMove = (e: PointerEvent) => {
    if (!pressed || e.pointerId !== pointer) return;
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > PRESS_MOVE) release();
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId === pointer) release();
  };
  const opts = { capture: true, passive: true } as const;
  root.addEventListener('pointerdown', onDown, opts);
  root.addEventListener('pointermove', onMove, opts);
  root.addEventListener('pointerup', onUp, opts);
  root.addEventListener('pointercancel', onUp, opts);
  root.addEventListener('dragstart', release, opts);
  root.defaultView?.addEventListener('blur', release);
  // iOS Safari only applies :active to a touch once a touchstart listener exists; with one, the
  // keyboard's and the mouse's :active and the touch's agree.
  const noop = () => undefined;
  root.addEventListener('touchstart', noop, opts);
  return () => {
    release();
    root.removeEventListener('pointerdown', onDown, opts);
    root.removeEventListener('pointermove', onMove, opts);
    root.removeEventListener('pointerup', onUp, opts);
    root.removeEventListener('pointercancel', onUp, opts);
    root.removeEventListener('dragstart', release, opts);
    root.defaultView?.removeEventListener('blur', release);
    root.removeEventListener('touchstart', noop, opts);
  };
}
