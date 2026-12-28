import i18n from '@/i18n';
import { quoteFor } from '@/shared/quotes';
import { localDay, QUOTE_DAY_KEY, showQuote } from './launch';

/** Loaded only when a quote is due: picks the day's line in the app's language and shows it once. */
export function showTodaysQuote(now = new Date()): void {
  const day = localDay(now);
  const quote = quoteFor(day);
  showQuote(i18n.language.startsWith('es') ? quote.es : quote.en);
  try {
    localStorage.setItem(QUOTE_DAY_KEY, day);
  } catch {
    // Storage refused: the quote may come again on the next open today, which is harmless.
  }
}
