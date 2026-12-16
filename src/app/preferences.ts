import i18n, { PREFS_KEY, pickLocale, type Locale } from '@/i18n';

export type Theme = 'system' | 'light' | 'dark';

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
  if (shipped?.some((m) => !m.el.isConnected)) shipped = null;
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
export function rememberPreferences(prefs: { locale?: Locale; theme?: Theme }, at = Date.now()): void {
  try {
    const next = { ...readPreferences(), ...prefs, at };
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the preference still applies for this visit.
  }
  if (prefs.locale) applyLocale(prefs.locale);
  if (prefs.theme) applyTheme(prefs.theme);
}

function readPreferences(): { locale?: Locale; theme?: Theme; at?: number } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    if (typeof raw !== 'object' || raw === null) return {};
    const { locale, theme, at } = raw as Record<string, unknown>;
    return {
      ...(typeof locale === 'string' ? { locale: pickLocale([locale]) } : {}),
      ...(THEMES.includes(theme as Theme) ? { theme: theme as Theme } : {}),
      ...(typeof at === 'number' ? { at } : {}),
    };
  } catch {
    return {};
  }
}

/**
 * When this device's language and theme were last set (0 if never). A copy of the account's
 * settings older than that, such as the one kept for offline use, must not undo a newer choice.
 */
export function rememberedAt(): number {
  return readPreferences().at ?? 0;
}

/** At start-up: the theme this device last used (src/i18n starts in its language). */
export function restorePreferences(): void {
  const prefs = readPreferences();
  if (prefs.theme) applyTheme(prefs.theme);
}

/**
 * The account's language and theme, as last loaded: applied and kept on this device, unless this
 * device chose since (the copy kept for offline use can be older), or a ?lang= link is open.
 */
export function syncPreferences(prefs: { locale: Locale; theme: Theme }, loadedAt: number): void {
  const linked = typeof location !== 'undefined' && new URLSearchParams(location.search).has('lang');
  if (loadedAt < rememberedAt()) return;
  rememberPreferences(linked ? { theme: prefs.theme } : prefs, loadedAt);
}
