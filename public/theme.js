// Before the first paint (render-blocking, from <head>): the theme chosen in Me on this device
// (src/app/preferences.ts keeps it in `grw-prefs`), so the launch screen is drawn in it from the
// first frame rather than in the device's scheme until the app's script arrives.
try {
  var theme = JSON.parse(localStorage.getItem('grw-prefs') || '{}').theme;
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {
  // No storage, or nothing readable: the device's own scheme, as before.
}
