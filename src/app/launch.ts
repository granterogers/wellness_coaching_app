/**
 * The launch screen (DECISIONS 2026-12-28, launch). index.html carries it, so it is painted with the
 * first frame, before any script: the logo in its light, its orbits drawing in. It never adds a wait:
 * it leaves as soon as the first screen is up. The one exception is the quote of the day, which the
 * installed app shows on its first open of each day (`./launchQuote`, loaded only then): the screen
 * stays for one breath, or until a tap or a key, with the quote risen in under the logo.
 */
export const QUOTE_DAY_KEY = 'grw-quote-day';
/** How long a quote that is due may keep the screen waiting for its words to load. */
export const QUOTE_WAIT_MS = 1500;
/** Longest the exit can take before the screen is removed anyway (the words sink, then the fade). */
const EXIT_MS = 900;
/** The launch graphics wait this long before drawing in (`--launch-wait`), so a quick start shows none. */
export const LAUNCH_WAIT_MS = 450;

let held = false;
let ready = false;
let gone = false;
let wait: ReturnType<typeof setTimeout> | undefined;

/** The device's own date, `YYYY-MM-DD`. */
export function localDay(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Fades the screen away and removes it; `quoted` when it held a quote (it always fades then). */
export function leaveLaunch(quoted = false): void {
  if (gone) return;
  gone = true;
  clearTimeout(wait);
  const el = document.getElementById('launch');
  if (!el) return;
  // Nothing drawn yet (a quick start), or a screen with its own hero next (sign-in, onboarding):
  // gone at once, so no half-drawn logo or second hero shows through a fade.
  if (!quoted && (performance.now() < LAUNCH_WAIT_MS || document.querySelector('#root .hero'))) {
    el.remove();
    return;
  }
  el.classList.add('launch-out');
  const remove = () => {
    el.remove();
  };
  el.addEventListener('animationend', (e) => {
    if (e.target === el) remove();
  });
  setTimeout(remove, EXIT_MS);
}

function letGo(): void {
  held = false;
  if (ready) leaveLaunch();
}

/** A quote is due: hold the screen (at most `QUOTE_WAIT_MS`) until it arrives. */
export function expectQuote(): void {
  if (gone || held) return;
  held = true;
  wait = setTimeout(letGo, QUOTE_WAIT_MS);
}

/** For the quote: the screen, still held for it, or null when it has gone or let go. */
export function claimLaunch(): HTMLElement | null {
  if (gone || !held) return null;
  clearTimeout(wait);
  return document.getElementById('launch');
}

/** The first screen is up: the launch screen goes, unless a quote is due or showing. */
export function appReady(): void {
  ready = true;
  if (!held) leaveLaunch();
}

/** For tests: start again from a fresh page. */
export function resetLaunch(): void {
  clearTimeout(wait);
  held = false;
  ready = false;
  gone = false;
}
