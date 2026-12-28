import { chosenLanguage } from '@/i18n';
import { quoteFor } from '@/shared/quotes';
import { claimLaunch, drawnIn, leaveLaunch, localDay, QUOTE_DAY_KEY } from './launch';

/** How long the line stays: long enough to read a finding and its source unhurried. */
export const QUOTE_HOLD_MS = 8000;
/** After a tap ends the quote, the click it makes is held back this long (Android sends it late). */
const SWALLOW_MS = 700;

/** Holds back the click a dismissing tap makes, which Android sends after the screen has gone. */
function swallowClick(): void {
  const done = () => {
    removeEventListener('click', stop, true);
    removeEventListener('pointerdown', done, true);
  };
  const stop = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    done();
  };
  addEventListener('click', stop, true);
  // A new press starts: whatever click follows is that press's own (the first one sent none).
  addEventListener('pointerdown', done, true);
  setTimeout(done, SWALLOW_MS);
}

/** Only the keys that would press something: reload and other shortcuts go on as usual. */
const KEYS = new Set(['Enter', ' ', 'Escape']);

/** Shows a line (and its source) under the logo, then leaves after a while, a tap or a key. */
export function showQuote(text: string, source?: string, lang?: string): boolean {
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
    if (KEYS.has(e.key)) e.preventDefault();
    end();
  };
  // One sentence each (quotes.test.ts), set whole: balanced wrapping does the rest.
  line.textContent = text;
  // The finding's source, on its own line beneath it.
  const cite = el.querySelector('.launch-source');
  if (cite && source) cite.textContent = source;
  if (drawnIn()) el.classList.add('launch-late');
  // A status only once there is something to say (an empty one would be a second status on the
  // page), holding the finding and its source, so both are read out.
  const words = el.querySelector('.launch-words');
  words?.setAttribute('role', 'status');
  // In its own language, whatever <html lang> says meanwhile (the app may open in English while
  // Spanish loads), so a screen reader reads it with the right voice.
  if (lang) words?.setAttribute('lang', lang);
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
  const lang = chosenLanguage();
  if (!showQuote(lang === 'es' ? quote.es : quote.en, quote.source, lang)) return;
  try {
    localStorage.setItem(QUOTE_DAY_KEY, day);
  } catch {
    // Storage refused: the quote may come again on the next open today, which is harmless.
  }
}
