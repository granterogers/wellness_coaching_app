import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import boot from './theme-boot.js?raw';
import { PREFS_KEY, pickLocale } from '@/i18n';
import { AUTH_STORAGE_KEY } from '@/adapters/supabase';
import { ENDED_FLAG } from '@/adapters/session-end';
import { DELETED_FLAG } from '@/client/me/deleteAccount';
import { emailFromHash, isIOS } from '@/shared/join';

// The saved-theme script, inlined into <head> (vite.config.ts), also decides whether sign-in drawn
// ahead (join.html, DECISIONS 2026-12-29) is shown. It can't import the app's own rules, so these
// tests hold it to them: where it says "on", the app's first render must draw exactly that page.

const DESKTOP =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';

interface Device {
  url?: string;
  userAgent?: string;
  maxTouchPoints?: number;
  languages?: string[];
  local?: Record<string, string>;
  session?: Record<string, string>;
  drawn?: boolean;
}

const html = document.documentElement;

function device({
  url = '/join',
  userAgent = DESKTOP,
  maxTouchPoints = 0,
  languages = ['en-GB'],
  local = {},
  session = {},
  drawn = true,
}: Device) {
  history.replaceState(null, '', url);
  Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true });
  Object.defineProperty(navigator, 'maxTouchPoints', { value: maxTouchPoints, configurable: true });
  Object.defineProperty(navigator, 'languages', { value: languages, configurable: true });
  localStorage.clear();
  sessionStorage.clear();
  for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(session)) sessionStorage.setItem(k, v);
  html.removeAttribute('data-theme');
  if (drawn) html.setAttribute('data-prerender', '');
  else html.removeAttribute('data-prerender');
  document.body.innerHTML = drawn
    ? '<div id="root" data-prerendered><form><input type="email" value="">' +
      '<button type="submit" class="btn btn-primary"><span>Send me a code</span></button></form></div>' +
      '<template id="drawn-failed"><p id="join-not-loaded" role="alert">Not loaded</p>' +
      '<button type="button" data-reload="">Try again</button></template>'
    : '<div id="root"></div>';
}

function run(d: Device): string | null {
  device(d);
  // As the page runs it: an inline script, in the document's own window.
  const script = document.createElement('script');
  script.textContent = boot;
  document.head.append(script);
  script.remove();
  return html.getAttribute('data-prerender');
}

describe('sign-in drawn ahead, before the first paint', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/join');
  });
  afterEach(() => {
    html.removeAttribute('data-prerender');
    html.removeAttribute('data-theme');
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
  });

  it('touches nothing on a page that arrived empty (every page but /join)', () => {
    expect(run({ url: '/today', drawn: false })).toBeNull();
  });

  it('shows on a computer or an Android phone, nobody signed in, in English', () => {
    expect(run({})).toBe('on');
    expect(run({ userAgent: ANDROID, languages: ['en-US', 'es'] })).toBe('on');
    // Neither English nor Spanish on the device: the app opens in English.
    expect(run({ languages: ['fr-FR', 'de'] })).toBe('on');
    expect(run({ languages: [] })).toBe('on');
  });

  it('stays hidden where the first render draws something else', () => {
    // Signed in: the app goes on to Today.
    expect(run({ local: { [AUTH_STORAGE_KEY]: '{}' } })).toBe('off');
    // Spanish, by the link, the language chosen in Me, or the device.
    expect(run({ url: '/join?lang=es' })).toBe('off');
    expect(run({ local: { [PREFS_KEY]: JSON.stringify({ locale: 'es' }) } })).toBe('off');
    expect(run({ languages: ['es-MX', 'en'] })).toBe('off');
    // iPhone and iPad (which may say it is a Mac): the install guide comes first.
    expect(run({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe('off');
    expect(run({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5 })).toBe('off');
    // A note to show: the account was deleted here, or the session ended elsewhere.
    expect(run({ session: { [DELETED_FLAG]: '1' } })).toBe('off');
    expect(run({ session: { [ENDED_FLAG]: '1' } })).toBe('off');
    // Storage it can't read: not sure, so hidden.
    expect(run({ local: { [PREFS_KEY]: '{not json' } })).toBe('off');
  });

  it('follows the app’s own order for the language: the link, then Me, then the device', () => {
    expect(run({ url: '/join?lang=en', languages: ['es'] })).toBe('on');
    expect(run({ local: { [PREFS_KEY]: JSON.stringify({ locale: 'en' }) }, languages: ['es'] })).toBe('on');
    expect(run({ url: '/join?lang=es', local: { [PREFS_KEY]: JSON.stringify({ locale: 'en' }) } })).toBe(
      'off',
    );
    // A Mac with no touch is a Mac.
    expect(run({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 })).toBe('on');
  });

  it('agrees with the app on the language and the device, whatever they are', () => {
    const tag = fc.constantFrom('', 'en', 'en-GB', 'EN-us', 'es', 'es-ES', 'ES', 'fr', 'de-DE', 'pt-BR');
    fc.assert(
      fc.property(
        tag,
        tag,
        fc.array(tag, { maxLength: 4 }),
        fc.constantFrom(DESKTOP, ANDROID, IPHONE, IPAD_AS_MAC),
        fc.constantFrom(0, 1, 5),
        (lang, chosen, languages, userAgent, maxTouchPoints) => {
          const url = lang ? `/join?lang=${lang}` : '/join';
          const local = chosen ? { [PREFS_KEY]: JSON.stringify({ locale: chosen }) } : {};
          const english = pickLocale([lang, chosen, ...languages]) === 'en';
          const ios = isIOS({ userAgent, maxTouchPoints });
          expect(run({ url, local, languages, userAgent, maxTouchPoints })).toBe(
            english && !ios ? 'on' : 'off',
          );
        },
      ),
    );
  });

  it('puts an invite’s address into the field as the page is read, as the app would', () => {
    const hashes = fc.oneof(
      fc.constantFrom(
        '#email=Ana%40Example.com',
        '#email=%20ana@example.com%20',
        '#email=not-an-email',
        '#email=',
        '#other=1',
        '',
        '#email=a@b.co&x=1',
      ),
      fc.emailAddress().map((e) => `#email=${encodeURIComponent(e)}`),
    );
    fc.assert(
      fc.property(hashes, (hash) => {
        run({ url: `/join${hash}` });
        document.dispatchEvent(new Event('readystatechange'));
        const field = document.querySelector('input');
        expect(field?.value).toBe(emailFromHash(hash) ?? '');
      }),
    );
  });

  const submit = () => {
    const event = new Event('submit', { bubbles: true, cancelable: true });
    document.querySelector('form')?.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const root = () => document.getElementById('root');
  const send = () => document.querySelector<HTMLButtonElement>('button[type="submit"]');

  it('holds a submit until the app has taken the page over, noting it for the app, then lets the app have it', () => {
    run({});
    expect(submit()).toBe(true);
    // Held, not lost: the app sends it once it takes over (src/app/drawn.ts, sendHeld).
    expect(document.querySelector('form')?.hasAttribute('data-held')).toBe(true);
    expect(send()?.getAttribute('aria-busy')).toBe('true');
    // Still held while the app is taking over.
    root()?.setAttribute('data-prerendered', 'adopting');
    expect(submit()).toBe(true);
    root()?.removeAttribute('data-prerendered');
    expect(submit()).toBe(false);
  });

  it('says so and offers a reload if the app’s script can’t load, and sends nothing', () => {
    run({});
    expect(submit()).toBe(true);
    const script = document.createElement('script');
    document.body.append(script);
    script.dispatchEvent(new Event('error'));
    expect(root()?.getAttribute('data-prerendered')).toBe('failed');
    expect(document.querySelector('#root form [role="alert"]')).toHaveTextContent('Not loaded');
    expect(document.querySelector('#root form [data-reload]')).toHaveTextContent('Try again');
    expect(send()).toBeDisabled();
    expect(send()?.hasAttribute('aria-busy')).toBe(false);
    expect(document.querySelector('form')?.hasAttribute('data-held')).toBe(false);
    // A submit now goes nowhere, and nothing waits to send it.
    expect(submit()).toBe(true);
    expect(document.querySelector('form')?.hasAttribute('data-held')).toBe(false);
    // Only once.
    script.dispatchEvent(new Event('error'));
    expect(document.querySelectorAll('#root form [role="alert"]')).toHaveLength(1);
  });

  it('ignores a failing image or a script failing once the app is taking over', () => {
    run({});
    const image = document.createElement('img');
    document.body.append(image);
    image.dispatchEvent(new Event('error'));
    expect(root()?.getAttribute('data-prerendered')).toBe('');
    root()?.setAttribute('data-prerendered', 'adopting');
    const script = document.createElement('script');
    document.body.append(script);
    script.dispatchEvent(new Event('error'));
    expect(root()?.getAttribute('data-prerendered')).toBe('adopting');
    expect(document.querySelector('#root form [role="alert"]')).toBeNull();
  });

  /** Runs the script on `d`, and returns what it set to run 15 s on (jsdom's own timer task). */
  const giveUpOf = (d: Device) => {
    const later = vi.spyOn(globalThis, 'setTimeout');
    run(d);
    const waits = later.mock.calls.filter(([, ms]) => ms === 15000);
    later.mockRestore();
    return waits.map(([task]) => task as () => void);
  };

  it('gives up 15 s on if the app hasn’t started', () => {
    const waits = giveUpOf({});
    expect(waits).toHaveLength(1);
    waits[0]?.();
    expect(root()?.getAttribute('data-prerendered')).toBe('failed');
    expect(document.querySelector('#root form [role="alert"]')).toHaveTextContent('Not loaded');
  });

  it('doesn’t give up on a page the app is taking over', () => {
    const waits = giveUpOf({});
    root()?.setAttribute('data-prerendered', 'adopting');
    waits[0]?.();
    expect(root()?.getAttribute('data-prerendered')).toBe('adopting');
    expect(document.querySelector('#root form [role="alert"]')).toBeNull();
  });

  it('sets no wait and holds nothing where the page stays hidden', () => {
    const listen = vi.spyOn(document, 'addEventListener');
    expect(giveUpOf({ url: '/join?lang=es' })).toHaveLength(0);
    expect(listen.mock.calls.map(([type]) => type)).toEqual([]);
    listen.mockRestore();
  });

  it('still sets the saved theme first', () => {
    expect(run({ local: { [PREFS_KEY]: JSON.stringify({ theme: 'dark', locale: 'es' }) } })).toBe('off');
    expect(html.dataset.theme).toBe('dark');
  });
});
