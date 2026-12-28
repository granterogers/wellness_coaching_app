import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appReady,
  expectQuote,
  localDay,
  QUOTE_WAIT_MS,
  quoteDue,
  resetLaunch,
  type Opening,
} from './launch';
import { QUOTE_HOLD_MS, showQuote } from './launchQuote';

/** The launch screen; `drawn` once its graphics have started to draw in (past `--launch-wait`). */
function mount(drawn = true) {
  document.body.innerHTML =
    '<div id="launch" class="launch"><div class="launch-hero" aria-hidden="true">' +
    `<span class="logo launch-mark" style="opacity: ${drawn ? '1' : '0'}"></span></div>` +
    '<div class="launch-words"><p class="launch-quote"><span class="launch-quote-text"></span></p>' +
    '<p class="launch-cite"><span class="launch-source"></span></p></div></div><div id="root"></div>';
  return document.getElementById('launch') as HTMLElement;
}
const launch = () => document.getElementById('launch');

describe('launch screen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetLaunch();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a quick start, before anything has drawn in, removes it at once with no fade', () => {
    mount(false);
    appReady();
    expect(launch()).toBeNull();
  });

  it('a screen with its own hero (sign-in) takes over at once, so no second hero shows through', () => {
    mount();
    document.getElementById('root')?.insertAdjacentHTML('beforeend', '<div class="hero"></div>');
    appReady();
    expect(launch()).toBeNull();
  });

  it('leaves as soon as the first screen is up, and is removed once it has faded', () => {
    const el = mount();
    appReady();
    expect(el.classList.contains('launch-out')).toBe(true);
    el.dispatchEvent(new Event('animationend'));
    expect(launch()).toBeNull();
  });

  it('is removed even if the fade never reports its end', () => {
    mount();
    appReady();
    vi.advanceTimersByTime(900);
    expect(launch()).toBeNull();
  });

  it('a quote that is due holds the screen until it arrives, then for one breath', () => {
    const el = mount();
    expectQuote();
    appReady();
    expect(el.classList.contains('launch-out')).toBe(false);
    // No empty status before there is a quote to say.
    expect(el.querySelector('[role="status"]')).toBeNull();
    showQuote('Slow down. You are not behind.');
    expect(el.querySelector('.launch-words')?.getAttribute('role')).toBe('status');
    // Without a source, the source line stays empty.
    expect(el.querySelector('.launch-source')?.textContent ?? '').toBe('');
    expect(el.querySelector('.launch-quote-text')?.textContent).toBe('Slow down. You are not behind.');
    expect(el.classList.contains('launch-has-quote')).toBe(true);
    vi.advanceTimersByTime(QUOTE_HOLD_MS - 1);
    expect(el.classList.contains('launch-out')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(el.classList.contains('launch-out')).toBe(true);
  });

  it('a tap or a key ends the quote at once, and the tap reaches nothing beneath', () => {
    const el = mount();
    expectQuote();
    showQuote('Begin again.');
    const tap = new Event('pointerdown', { cancelable: true });
    el.dispatchEvent(tap);
    expect(tap.defaultPrevented).toBe(true);
    expect(el.classList.contains('launch-out')).toBe(true);
    // The click the tap makes afterwards (Android sends it once the screen has gone) reaches nothing.
    const button = document.createElement('button');
    let pressed = 0;
    button.addEventListener('click', () => {
      pressed += 1;
    });
    document.body.append(button);
    button.click();
    expect(pressed).toBe(0);
    // Later clicks go through.
    vi.advanceTimersByTime(700);
    button.click();
    expect(pressed).toBe(1);

    resetLaunch();
    const again = mount();
    expectQuote();
    showQuote('Begin again.');
    const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.dispatchEvent(key);
    expect(again.classList.contains('launch-out')).toBe(true);
    expect(key.defaultPrevented).toBe(true);
  });

  it('a quote that doesn’t arrive in time adds no more wait', () => {
    const el = mount();
    expectQuote();
    appReady();
    vi.advanceTimersByTime(QUOTE_WAIT_MS);
    expect(el.classList.contains('launch-out')).toBe(true);
    // Arriving late, it is not shown.
    showQuote('Too late.');
    expect(el.querySelector('.launch-quote-text')?.textContent).toBe('');
  });

  it('a quote that doesn’t arrive before the app is ready leaves with the app', () => {
    const el = mount();
    expectQuote();
    vi.advanceTimersByTime(QUOTE_WAIT_MS);
    expect(el.classList.contains('launch-out')).toBe(false);
    appReady();
    expect(el.classList.contains('launch-out')).toBe(true);
  });

  it('does nothing without its element', () => {
    document.body.innerHTML = '';
    expect(() => {
      expectQuote();
      showQuote('x');
      appReady();
    }).not.toThrow();
  });

  it('names the device’s own date', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDay(new Date(2026, 11, 28, 0, 0))).toBe('2026-12-28');
  });
});

describe('when the quote is due', () => {
  const open: Opening = {
    standalone: true,
    onboarded: true,
    path: '/today',
    reopened: false,
    lastQuoteDay: '2027-01-04',
    today: '2027-01-05',
  };
  it('on the installed app’s first open of a day, on any tab', () => {
    for (const path of ['/', '/today', '/week', '/sessions', '/me', '/today/']) {
      expect(quoteDue({ ...open, path })).toBe(true);
    }
    expect(quoteDue({ ...open, lastQuoteDay: null })).toBe(true);
  });
  it('not in a browser tab, before onboarding, on a reload, or twice a day', () => {
    expect(quoteDue({ ...open, standalone: false })).toBe(false);
    expect(quoteDue({ ...open, onboarded: false })).toBe(false);
    expect(quoteDue({ ...open, reopened: true })).toBe(false);
    expect(quoteDue({ ...open, lastQuoteDay: '2027-01-05' })).toBe(false);
  });
  it('not on the coach’s pages, sign-in, onboarding or a page inside a tab', () => {
    for (const path of ['/coach', '/coach/clients/x', '/join', '/welcome', '/sessions/abc', '/styleguide']) {
      expect(quoteDue({ ...open, path })).toBe(false);
    }
  });
});

describe('a finding and its source', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetLaunch();
    document.body.innerHTML =
      '<div id="launch" class="launch"><div class="launch-hero" aria-hidden="true">' +
      '<span class="logo launch-mark" style="opacity: 1"></span></div><div class="launch-words">' +
      '<p class="launch-quote"><span class="launch-quote-text"></span></p>' +
      '<p class="launch-cite"><span class="launch-source"></span></p></div></div><div id="root"></div>';
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the finding whole, and its source beneath', () => {
    expectQuote();
    showQuote('A nap helped for up to 2.5 hours.', 'Brooks & Lack, 2006');
    const line = document.querySelector('.launch-quote-text');
    expect(line?.textContent).toBe('A nap helped for up to 2.5 hours.');
    expect(line?.children).toHaveLength(0);
    expect(document.querySelector('.launch-source')?.textContent).toBe('Brooks & Lack, 2006');
  });
});
