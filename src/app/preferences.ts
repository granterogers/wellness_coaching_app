import i18n, { pickLocale, type Locale } from '@/i18n';

export type Theme = 'system' | 'light' | 'dark';

const KEY = 'grw-prefs';
const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

/** The theme-color meta tags as index.html ships them (one per colour scheme). */
let shipped: { el: HTMLMetaElement; content: string }[] | null = null;

/**
 * Light, dark, or the device's own setting: `data-theme` on <html> (tokens.css follows it), and the
 * status-bar colour (theme-color) to match.
 */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  shipped ??= [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((el) => ({
    el,
    content: el.content,
  }));
  if (theme === 'system') {
    delete root.dataset.theme;
    for (const m of shipped) m.el.content = m.content;
    return;
  }
  root.dataset.theme = theme;
  const bg = getComputedStyle(root).getPropertyValue('--color-bg').trim();
  if (bg) for (const m of shipped) m.el.content = bg;
}

export function applyLocale(locale: Locale): void {
  if (i18n.language !== locale) void i18n.changeLanguage(locale);
}

/**
 * Kept on this device too, so the app opens in the client's language and theme before anything
 * loads (offline included). The server copy wins once it arrives.
 */
export function rememberPreferences(prefs: { locale?: Locale; theme?: Theme }): void {
  try {
    const next = { ...readPreferences(), ...prefs };
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the preference still applies for this visit.
  }
  if (prefs.locale) applyLocale(prefs.locale);
  if (prefs.theme) applyTheme(prefs.theme);
}

function readPreferences(): { locale?: Locale; theme?: Theme } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (typeof raw !== 'object' || raw === null) return {};
    const { locale, theme } = raw as Record<string, unknown>;
    return {
      ...(typeof locale === 'string' ? { locale: pickLocale([locale]) } : {}),
      ...(THEMES.includes(theme as Theme) ? { theme: theme as Theme } : {}),
    };
  } catch {
    return {};
  }
}

/** At start-up: the language and theme this device last used (a ?lang= link still wins). */
export function restorePreferences(): void {
  const prefs = readPreferences();
  const linked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lang');
  if (prefs.locale && !linked) applyLocale(prefs.locale);
  if (prefs.theme) applyTheme(prefs.theme);
}
