/**
 * Sign-in arrives drawn (DECISIONS 2026-12-29): the build writes /join's first render into the page
 * (scripts/prerender.ts → join.html, `#root[data-prerendered]`), and the saved-theme script decides
 * before the first paint whether it is right for this device (`<html data-prerender="on|off">`,
 * src/app/theme-boot.js). The app then adopts it in place (hydration), or empties it and draws the
 * page itself.
 */
export const DRAWN_ATTR = 'data-prerendered';

export type Arrival = 'adopt' | 'discard' | 'empty';

/**
 * What to do with what the page arrived with in `root`: adopted only where the saved-theme script
 * showed it and it is still as drawn (not given up on as never loading: "failed").
 */
export function arrival(root: HTMLElement, html: HTMLElement = document.documentElement): Arrival {
  if (!root.hasAttribute(DRAWN_ATTR)) return 'empty';
  return html.getAttribute('data-prerender') === 'on' && root.getAttribute(DRAWN_ATTR) === ''
    ? 'adopt'
    : 'discard';
}

/** Marks a page drawn ahead as being taken over, so the saved-theme script won't give up on it. */
export function adopting(root: HTMLElement): void {
  root.setAttribute(DRAWN_ATTR, 'adopting');
}

/**
 * A submit pressed before the app took the page over, held by the saved-theme script (the form
 * marked `data-held`, its button busy), is sent once, as soon as the app has caught up with what
 * was typed (replayTyping's changes are committed by the next task).
 */
export function sendHeld(root: HTMLElement): void {
  const form = root.querySelector<HTMLFormElement>('form[data-held]');
  if (!form) return;
  form.removeAttribute('data-held');
  for (const busy of form.querySelectorAll('[aria-busy]')) busy.removeAttribute('aria-busy');
  setTimeout(() => {
    if (form.isConnected) form.requestSubmit();
  }, 0);
}

/** Empties a page drawn ahead that this device won't adopt, so the app draws into a clean root. */
export function discard(root: HTMLElement): void {
  root.replaceChildren();
  root.removeAttribute(DRAWN_ATTR);
}

interface Initialising {
  state: { initialized: boolean };
  subscribe: (listener: (state: { initialized: boolean }) => void) => () => void;
}

/**
 * Settles once the router has loaded what the first route needs (a lazy screen's code): until then
 * it draws its fallback, which isn't the page drawn ahead, so adopting earlier would throw it away.
 */
export function routerReady(router: Initialising): Promise<void> {
  if (router.state.initialized) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = router.subscribe((state) => {
      if (!state.initialized) return;
      stop();
      resolve();
    });
  });
}

/**
 * What was typed into the page drawn ahead before the app took it over reaches the app as typing
 * would. React adopted each field with its value as it then stood, so it would not see that typing
 * as a change: its copy is set back to the drawn value first, then the field's own value restored and
 * announced. Fields still at their drawn value are left alone.
 */
export function replayTyping(root: HTMLElement): void {
  const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  for (const field of root.querySelectorAll('input')) {
    const typed = field.value;
    if (typed === field.defaultValue) continue;
    field.value = field.defaultValue;
    own?.set?.call(field, typed);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
