/**
 * The launch screen (DECISIONS 2026-12-28, launch). index.html carries it, so it is painted with the
 * first frame, before any script: the logo in its light, its orbits drawing in. It never adds a wait:
 * it leaves as soon as the first screen is up. The one exception is the quote of the day, which the
 * installed app shows on its first open of each day (`./launchQuote`, loaded only then): the screen
 * stays for a few seconds (long enough to read it), or until a tap or a key, with the quote risen in under the logo.
 */
export const QUOTE_DAY_KEY = 'grw-quote-day';
/** Set for the life of a window (sessionStorage): reloads and in-app full loads aren't an open. */
export const OPENED_KEY = 'grw-opened';
/** How long a quote that is due may keep the screen waiting for its words to load. */
export const QUOTE_WAIT_MS = 1500;
/** Longest the exit can take before the screen is removed anyway (the words sink, then the fade). */
const EXIT_MS = 900;

let held = false;
let ready = false;
let gone = false;
let wait: ReturnType<typeof setTimeout> | undefined;

/** The device's own date, `YYYY-MM-DD` (Swedish dates are written that way). */
export function localDay(now = new Date()): string {
  return now.toLocaleDateString('sv');
}

export interface Opening {
  standalone: boolean;
  onboarded: boolean;
  path: string;
  /** This window has already opened the app once (a reload, an update's full load). */
  reopened: boolean;
  lastQuoteDay: string | null;
  today: string;
}

/**
 * Whether this load is the day's open that shows the quote: the installed app, cold-started (not a
 * reload within the same window), for a client through onboarding, on one of the tabs, and not yet
 * today.
 */
export function quoteDue(o: Opening): boolean {
  return (
    o.standalone &&
    o.onboarded &&
    !o.reopened &&
    /^\/(today|week|sessions|me)?\/?$/.test(o.path) &&
    o.lastQuoteDay !== o.today
  );
}

/** Whether the launch graphics have started to draw in (they wait `--launch-wait` first). */
export function drawnIn(): boolean {
  const mark = document.querySelector('#launch .launch-mark');
  return !!mark && Number(getComputedStyle(mark).opacity) > 0;
}

/** Fades the screen away and removes it; `quoted` when it held a quote (it always fades then). */
export function leaveLaunch(quoted = false): void {
  if (gone) return;
  gone = true;
  clearTimeout(wait);
  const el = document.getElementById('launch');
  if (!el) return;
  // Nothing drawn yet (a quick start), or a screen with its own hero next (sign-in, onboarding):
  // gone at once, so no half-drawn logo or second hero shows through a fade. (The hero first: it
  // needs no style worked out, which reading the logo's opacity does.)
  if (!quoted && (document.querySelector('#root .hero') || !drawnIn())) {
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
