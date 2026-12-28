import i18n from '@/i18n';
import { quoteFor } from '@/shared/quotes';
import { claimLaunch, leaveLaunch, localDay, QUOTE_DAY_KEY } from './launch';

/** How long the quote stays: one slow breath, in and out. */
export const QUOTE_HOLD_MS = 5500;
/** After a tap ends the quote, the click it makes is held back this long (Android sends it late). */
const SWALLOW_MS = 700;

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

/** Shows a line under the logo, then leaves after one breath, a tap or a key. */
export function showQuote(text: string): boolean {
  const el = claimLaunch();
  const line = el?.querySelector('.launch-quote-text');
  if (!el || !line) return false;
  const end = () => {
    clearTimeout(timer);
    el.removeEventListener('pointerdown', onTap);
    removeEventListener('keydown', onKey, true);
    leaveLaunch(true);
  };
  // The tap and the key are for the quote, not for whatever lies under it or has focus.
  const onTap = (e: PointerEvent) => {
    e.preventDefault();
    swallowClick();
    end();
  };
  const onKey = (e: KeyboardEvent) => {
    e.preventDefault();
    end();
  };
  line.textContent = text;
  el.classList.add('launch-has-quote');
  el.addEventListener('pointerdown', onTap);
  addEventListener('keydown', onKey, true);
  const timer = setTimeout(end, QUOTE_HOLD_MS);
  return true;
}

/** Loaded only when a quote is due: picks the day's line in the app's language and shows it once. */
export function showTodaysQuote(now = new Date()): void {
  const day = localDay(now);
  const quote = quoteFor(day);
  if (!showQuote(i18n.language.startsWith('es') ? quote.es : quote.en)) return;
  try {
    localStorage.setItem(QUOTE_DAY_KEY, day);
  } catch {
    // Storage refused: the quote may come again on the next open today, which is harmless.
  }
}
