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
