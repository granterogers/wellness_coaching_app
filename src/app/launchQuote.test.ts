import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { quoteFor } from '@/shared/quotes';
import { expectQuote, QUOTE_DAY_KEY, resetLaunch } from './launch';
import { showTodaysQuote } from './launchQuote';

describe('the day’s quote', () => {
  beforeEach(() => {
    resetLaunch();
    localStorage.clear();
    document.body.innerHTML =
      '<div id="launch"><p class="launch-quote" role="status"><span class="launch-quote-text"></span></p></div>';
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the line for the device’s date in the app’s language, and marks the day', async () => {
    const day = new Date(2027, 0, 5, 9);
    expectQuote();
    showTodaysQuote(day);
    expect(document.querySelector('.launch-quote-text')?.textContent).toBe(quoteFor('2027-01-05').en);
    expect(localStorage.getItem(QUOTE_DAY_KEY)).toBe('2027-01-05');

    resetLaunch();
    document.body.innerHTML =
      '<div id="launch"><p class="launch-quote" role="status"><span class="launch-quote-text"></span></p></div>';
    await i18n.changeLanguage('es');
    expectQuote();
    showTodaysQuote(day);
    expect(document.querySelector('.launch-quote-text')?.textContent).toBe(quoteFor('2027-01-05').es);
  });

  it('a quote that comes too late is not shown, and the day is not used up', () => {
    showTodaysQuote(new Date(2027, 0, 5, 9));
    expect(document.querySelector('.launch-quote-text')?.textContent).toBe('');
    expect(localStorage.getItem(QUOTE_DAY_KEY)).toBeNull();
  });
});
