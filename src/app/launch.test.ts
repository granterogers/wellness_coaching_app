import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appReady, expectQuote, LAUNCH_WAIT_MS, localDay, QUOTE_WAIT_MS, resetLaunch } from './launch';
import { QUOTE_HOLD_MS, showQuote } from './launchQuote';

function mount() {
  document.body.innerHTML =
    '<div id="launch" class="launch"><div class="launch-hero" aria-hidden="true"></div>' +
    '<p class="launch-quote" role="status"><span class="launch-quote-text"></span></p></div><div id="root"></div>';
  return document.getElementById('launch') as HTMLElement;
}
const launch = () => document.getElementById('launch');

describe('launch screen', () => {
  let now = 1000;
  beforeEach(() => {
    vi.useFakeTimers();
    resetLaunch();
    // Past the wait: the graphics have started to draw in.
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a quick start, before anything has drawn in, removes it at once with no fade', () => {
    mount();
    now = LAUNCH_WAIT_MS - 1;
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
    showQuote('Slow down. You are not behind.');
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
