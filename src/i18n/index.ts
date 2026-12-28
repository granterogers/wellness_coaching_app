import i18n, { type BackendModule } from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import { PREFS_KEY } from './prefs';

export { PREFS_KEY };

export const SUPPORTED_LOCALES = ['en', 'es'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

/** The locale for dates and numbers: British English (17 December 2026), neutral Spanish. */
export function formatLocale(language: string): string {
  return language.startsWith('es') ? 'es' : 'en-GB';
}

export function pickLocale(candidates: readonly string[]): Locale {
  for (const c of candidates) {
    const base = c.toLowerCase().split('-')[0];
    if (base === 'en' || base === 'es') return base;
  }
  return 'en';
}

/** <html lang>, which screen readers use to pick a voice. */
function sayLanguage(language: string): void {
  if (typeof document !== 'undefined') document.documentElement.lang = language;
}

let following = false;
/**
 * From the first screen on, <html lang> follows every switch. Not before: the app starts in English
 * while a Spanish device's strings load, and <html> already says Spanish for that wait.
 */
function followLanguage(): void {
  if (following) return;
  following = true;
  sayLanguage(i18n.language);
  i18n.on('languageChanged', sayLanguage);
}

/** The language this device last used, if any. */
function rememberedLocale(): string {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    const locale = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).locale : null;
    return typeof locale === 'string' ? locale : '';
  } catch {
    return '';
  }
}

type Strings = Record<string, unknown>;

/**
 * English ships with the app; Spanish is its own small chunk, fetched only by a device that uses it
 * (the service worker precaches it, so it is there offline too). DECISIONS 2026-12-28.
 */
const load: Record<Locale, () => Promise<Strings>> = {
  en: () => Promise.resolve(en),
  es: () => import('./locales/es.json').then((m) => m.default),
};

/** Strings added to a language before it was loaded (the coach's, from the coach chunk). */
const waiting = new Map<Locale, Strings[]>();

/**
 * Adds strings under their own top-level keys (the coach's `coach.*`) to a language: now if it is
 * loaded, or as it lands, so loading never mistakes a few added keys for the whole language.
 */
export function addStrings(language: Locale, strings: Strings): void {
  if (i18n.hasResourceBundle(language, 'translation')) {
    i18n.addResourceBundle(language, 'translation', strings, true, false);
  } else {
    waiting.set(language, [...(waiting.get(language) ?? []), strings]);
  }
}

/** Whatever was added to a language while it loaded joins it as it lands, merged deep. */
function flushWaiting(language: string): void {
  const locale = pickLocale([language]);
  const added = waiting.get(locale);
  if (!added || !i18n.hasResourceBundle(locale, 'translation')) return;
  waiting.delete(locale);
  for (const strings of added) i18n.addResourceBundle(locale, 'translation', strings, true, false);
}

const lazyLocales: BackendModule = {
  type: 'backend',
  init: () => undefined,
  // Promise style (callbackApi: false): i18next stores what this resolves to as the language.
  callbackApi: false,
  // i18next types read as returning void, which its docs say also takes the promise form.
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- see above
  read: (language: string) => load[pickLocale([language])](),
};

const loading = new Map<Locale, Promise<boolean>>();

/**
 * Loads a language's strings if they aren't in yet; true once they are. One load at a time per
 * language, and a failed one (offline on a first visit) is simply tried again next time: the app
 * runs it, as i18next never reads a language twice. The store's 'added' event then merges in what
 * was held back for it (flushWaiting).
 */
function loadLanguage(locale: Locale): Promise<boolean> {
  if (i18n.hasResourceBundle(locale, 'translation')) return Promise.resolve(true);
  let pending = loading.get(locale);
  if (!pending) {
    pending = load[locale]()
      .then(
        (strings) => {
          i18n.addResourceBundle(locale, 'translation', strings, true, false);
          return true;
        },
        () => false,
      )
      .finally(() => loading.delete(locale));
    loading.set(locale, pending);
  }
  return pending;
}

let wanted: Locale | null = null;
/**
 * The language the app is showing or about to show: the one last asked for, while its strings
 * are on their way (the launch screen's fact of the day starts before Spanish lands).
 */
export function chosenLanguage(): Locale {
  return wanted ?? pickLocale([i18n.language]);
}

/** Read after an await: TypeScript would otherwise assume nothing changed it meanwhile. */
const stillWanted = (): Locale | null => wanted;

const retrying = new Set<Locale>();

/**
 * Tries a language again once the device is back online, or in 30 s if it already says it is:
 * one wait per language, however many times it was asked for meanwhile.
 */
function retryLater(locale: Locale): void {
  if (typeof window === 'undefined' || retrying.has(locale)) return;
  retrying.add(locale);
  const again = () => {
    retrying.delete(locale);
    if (wanted === locale) switchLanguage(locale);
  };
  if (navigator.onLine) setTimeout(again, 30_000);
  else window.addEventListener('online', again, { once: true });
}

/**
 * Switches language once its strings are in, so nothing shows half translated, and only if it is
 * still the one last asked for (Español then English before Spanish lands ends in English). If the
 * strings can't load, the screen stays as it is and tries again later (retryLater).
 */
export function switchLanguage(locale: Locale): void {
  wanted = locale;
  void loadLanguage(locale).then((ok) => {
    if (wanted !== locale) return;
    if (ok) {
      if (i18n.language !== locale) void i18n.changeLanguage(locale);
      return;
    }
    retryLater(locale);
  });
}

// ?lang=es (style guide, screenshots) wins, then the language chosen in Me on this device, then
// the device languages. Set on <html> at once, before its strings arrive (screen readers, CSS).
const firstLocale = pickLocale([
  ...(typeof location === 'undefined' ? [] : [new URLSearchParams(location.search).get('lang') ?? '']),
  ...(typeof localStorage === 'undefined' ? [] : [rememberedLocale()]),
  ...(typeof navigator === 'undefined' ? [] : navigator.languages),
]);
sayLanguage(firstLocale);

/**
 * Settles once the first language is ready, or has failed (at once for English). i18next starts in
 * English, which ships with the app, so react-i18next never holds the screen for a chunk; a Spanish
 * device switches as soon as its strings are in. If they can't load, the app stays in English and
 * tries again later (retryLater).
 */
export const i18nReady: Promise<void> = i18n
  .use(lazyLocales)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en } },
    partialBundledLanguages: true,
    lng: 'en',
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    returnNull: false,
  })
  .then(async () => {
    if (firstLocale === 'en') return;
    wanted = firstLocale;
    const ok = await loadLanguage(firstLocale);
    if (stillWanted() !== firstLocale) return; // another language was chosen meanwhile
    if (ok) await i18n.changeLanguage(firstLocale);
    else retryLater(firstLocale);
  })
  .finally(followLanguage);
i18n.store.on('added', flushWaiting);

/**
 * Settles when the app can render: once the first language is ready, or after `ms` at most. If
 * Spanish is still on its way then, the app opens in English and turns Spanish as it lands.
 */
export function readyWithin(ms: number): Promise<void> {
  return Promise.race([i18nReady, new Promise((resolve) => setTimeout(resolve, ms))]).then(followLanguage);
}

export default i18n;
