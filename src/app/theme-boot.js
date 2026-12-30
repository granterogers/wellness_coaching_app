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
// ("off") it stays hidden and the app draws the page itself, as on every other page (the page's
// own <style>, scripts/prerender.ts). An invite's address (/join#email=…, src/shared/join.ts) goes
// into the field as the page is read, as the app would put it there.
//
// `#root[data-prerendered]` says where the page stands: "" drawn and waiting for the app,
// "adopting" once the app has started taking it over (src/main.tsx), "failed" if its code never
// came. Until the app has it, a submit is held: the form is marked `data-held` and its button busy,
// and the app sends it once it takes over (src/app/drawn.ts). If the app's script fails to load, or
// hasn't started 15 s on, the form can't work: a line under it says so and offers a reload (the
// template drawn with the page), and the app, if it does arrive, draws the page afresh.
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
  var drawn = function () {
    var root = document.getElementById('root');
    return root && root.hasAttribute('data-prerendered') ? root : null;
  };
  document.addEventListener(
    'submit',
    function (event) {
      var root = drawn();
      if (!root) return;
      event.preventDefault();
      if (root.getAttribute('data-prerendered') === 'failed') return;
      var form = event.target;
      form.setAttribute('data-held', '');
      var button = event.submitter || form.querySelector('[type="submit"]');
      if (button) button.setAttribute('aria-busy', 'true');
    },
    true,
  );
  var fail = function () {
    var root = drawn();
    if (!root || root.getAttribute('data-prerendered') !== '') return;
    root.setAttribute('data-prerendered', 'failed');
    var form = root.querySelector('form');
    var notice = document.getElementById('drawn-failed');
    if (!form) return;
    var held = form.querySelectorAll('[aria-busy]');
    for (var j = 0; j < held.length; j++) held[j].removeAttribute('aria-busy');
    form.removeAttribute('data-held');
    var send = form.querySelector('[type="submit"]');
    if (send) send.disabled = true;
    if (!notice) return;
    form.appendChild(notice.content.cloneNode(true));
    var again = form.querySelector('[data-reload]');
    if (again) {
      again.addEventListener('click', function () {
        location.reload();
      });
    }
  };
  // A script that can't load (the app's own, or one it needs before it runs).
  document.addEventListener(
    'error',
    function (event) {
      if (event.target && event.target.tagName === 'SCRIPT') fail();
    },
    true,
  );
  setTimeout(fail, 15000);
})();
