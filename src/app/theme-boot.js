// Before the first paint (inlined into <head> by vite.config.ts, so no request waits on it; the CSP
// allows exactly this text by its hash, scripts/headers.ts): the theme chosen in Me on this device
// (src/app/preferences.ts keeps it in `grw-prefs`), so the launch screen and the status bar are drawn
// in it from the first frame, not in the device's scheme until the app's script arrives.
(function () {
  try {
    var theme = JSON.parse(localStorage.getItem('grw-prefs') || '{}').theme;
    if (theme !== 'light' && theme !== 'dark') return;
    document.documentElement.dataset.theme = theme;
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    var chosen = document.querySelector('meta[name="theme-color"][media*="' + theme + '"]');
    if (chosen) for (var i = 0; i < metas.length; i++) metas[i].content = chosen.content;
  } catch {
    // No storage, or nothing readable: the device's own scheme, as before.
  }
})();

// Sign-in arrives drawn (join.html, scripts/prerender.ts; DECISIONS 2026-12-29): the build drew
// /join as the app's first render draws it for a signed-out visitor in English on a device that
// isn't an iPhone or iPad. Shown at once ("on") only where that holds: nobody signed in here
// (src/adapters/supabase.ts keeps the session in `grw-auth`), English first (src/i18n: ?lang=, the
// language chosen in Me, then the device's), not iOS (src/shared/join.ts: the install guide comes
// first there), and no note from a deleted account or an ended session to show. Anywhere else
// ("off") it stays hidden and the app draws the page itself, as on every other page (app.css).
// An invite's address (/join#email=…, src/shared/join.ts) goes into the field as the page is read,
// as the app would put it there. Until the app has taken the page over, a submit is held.
(function () {
  var html = document.documentElement;
  if (!html.hasAttribute('data-prerender')) return;
  var on = false;
  var invited = '';
  try {
    var prefs = JSON.parse(localStorage.getItem('grw-prefs') || '{}') || {};
    var langs = [new URLSearchParams(location.search).get('lang') || '', prefs.locale || ''].concat(
      Array.prototype.slice.call(navigator.languages || []),
    );
    var english = true;
    for (var i = 0; i < langs.length; i++) {
      var base = String(langs[i]).toLowerCase().split('-')[0];
      if (base === 'en' || base === 'es') {
        english = base === 'en';
        break;
      }
    }
    var ua = navigator.userAgent;
    var ios = /\b(iPhone|iPad|iPod)\b/.test(ua) || (/\bMacintosh\b/.test(ua) && navigator.maxTouchPoints > 1);
    var address = new URLSearchParams(location.hash.replace(/^#/, '')).get('email');
    if (address !== null) {
      address = address.trim().toLowerCase();
      if (address.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) invited = address;
    }
    on =
      english &&
      !ios &&
      localStorage.getItem('grw-auth') === null &&
      sessionStorage.getItem('grw-deleted') === null &&
      sessionStorage.getItem('grw-session-ended') === null;
  } catch {
    on = false;
  }
  html.setAttribute('data-prerender', on ? 'on' : 'off');
  if (!on) return;
  if (invited) {
    var fill = function () {
      var field = document.querySelector('#root[data-prerendered] input[type="email"]');
      if (!field) return;
      field.value = invited;
      document.removeEventListener('readystatechange', fill);
    };
    document.addEventListener('readystatechange', fill);
  }
  document.addEventListener(
    'submit',
    function (event) {
      var root = document.getElementById('root');
      if (root && root.hasAttribute('data-prerendered')) event.preventDefault();
    },
    true,
  );
})();
