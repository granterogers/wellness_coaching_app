/**
 * The launch screen (DECISIONS 2026-12-28, launch). index.html carries it, so it is painted with the
 * first frame, before any script: the logo in its light, its orbits drawing in. It never adds a wait:
 * it leaves as soon as the first screen is up. The one exception is the quote of the day, which the
 * installed app shows on its first open of each day: then the screen stays for one breath (or until
 * a tap or a key) with the quote risen in under the logo.
 */
export const QUOTE_DAY_KEY = 'grw-quote-day';
/** How long the quote stays: one slow breath, in and out. */
export const QUOTE_HOLD_MS = 5500;
/** How long a quote that is due may keep the screen waiting for its words to load. */
export const QUOTE_WAIT_MS = 1500;
/** Longest the exit can take before the screen is removed anyway (the words sink, then the fade). */
const EXIT_MS = 900;
/** The launch graphics wait this long before drawing in (`--launch-wait`), so a quick start shows none. */
export const LAUNCH_WAIT_MS = 450;
/** After a tap ends the quote, the click it makes is held back this long (Android sends it late). */
const SWALLOW_MS = 700;

type Phase = 'loading' | 'waiting' | 'quote' | 'gone';
let phase: Phase = 'loading';
let ready = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function screen(): HTMLElement | null {
  return document.getElementById('launch');
}

/** The device's own date, `YYYY-MM-DD`. */
export function localDay(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function leave(): void {
  if (phase === 'gone') return;
  const quoted = phase === 'quote';
  phase = 'gone';
  clearTimeout(timer);
  removeEventListener('keydown', onKey, true);
  const el = screen();
  if (!el) return;
  el.removeEventListener('pointerdown', onTap);
  // Nothing drawn yet (a quick start), or a screen with its own hero next (sign-in, onboarding):
  // gone at once, so no half-drawn logo or second hero shows through a fade.
  if (!quoted && (performance.now() < LAUNCH_WAIT_MS || document.querySelector('#root .hero'))) {
    el.remove();
    return;
  }
  el.classList.add('launch-out');
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    el.remove();
  };
  el.addEventListener('animationend', (e) => {
    if (e.target === el) remove();
  });
  setTimeout(remove, EXIT_MS);
}

/** Holds back the click a dismissing tap makes, which Android sends after the screen has gone. */
function swallowClick(): void {
  const stop = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    removeEventListener('click', stop, true);
  };
  addEventListener('click', stop, true);
  setTimeout(() => {
    removeEventListener('click', stop, true);
  }, SWALLOW_MS);
}

function onTap(e: PointerEvent): void {
  // The tap is for the quote, not for whatever lies under it.
  e.preventDefault();
  swallowClick();
  leave();
}

function onKey(e: KeyboardEvent): void {
  // The key is for the quote too: Enter or Space don't also press what has focus.
  e.preventDefault();
  leave();
}

/** A quote is due: hold the screen (at most `QUOTE_WAIT_MS`) until it arrives. */
export function expectQuote(): void {
  if (phase !== 'loading') return;
  phase = 'waiting';
  timer = setTimeout(() => {
    if (phase === 'waiting') {
      phase = 'loading';
      if (ready) leave();
    }
  }, QUOTE_WAIT_MS);
}

/** Show the day's quote under the logo, then leave after one breath, a tap or a key. */
export function showQuote(text: string): void {
  const el = screen();
  if (!el || (phase !== 'waiting' && phase !== 'loading')) return;
  const line = el.querySelector('.launch-quote-text') ?? el.querySelector('.launch-quote');
  if (!line) return;
  clearTimeout(timer);
  phase = 'quote';
  line.textContent = text;
  el.classList.add('launch-has-quote');
  el.addEventListener('pointerdown', onTap);
  addEventListener('keydown', onKey, true);
  timer = setTimeout(leave, QUOTE_HOLD_MS);
}

/** The first screen is up: the launch screen goes, unless a quote is due or showing. */
export function appReady(): void {
  ready = true;
  if (phase === 'loading') leave();
}

/** For tests: start again from a fresh page. */
export function resetLaunch(): void {
  clearTimeout(timer);
  phase = 'loading';
  ready = false;
}
