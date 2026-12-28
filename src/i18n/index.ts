import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';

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

// Registered before init so the first language (not only later switches) reaches <html lang>,
// which screen readers use to pick a voice.
i18n.on('languageChanged', (lng) => {
  if (typeof document !== 'undefined') document.documentElement.lang = lng;
});

/** Where the app keeps this device's language and theme (src/app/preferences.ts writes it). */
export const PREFS_KEY = 'grw-prefs';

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
 * loaded, or with it once it is, so loading never mistakes a few added keys for the whole language.
 */
export function addStrings(language: Locale, strings: Strings): void {
  if (i18n.hasResourceBundle(language, 'translation')) {
    i18n.addResourceBundle(language, 'translation', strings, true, false);
  } else {
    waiting.set(language, [...(waiting.get(language) ?? []), strings]);
  }
}

const lazyLocales = {
  type: 'backend' as const,
  init: () => undefined,
  read(language: string, _ns: string, done: (error: unknown, strings?: Strings) => void) {
    const locale = pickLocale([language]);
    load[locale]().then(
      (strings) => {
        const added = waiting.get(locale) ?? [];
        waiting.delete(locale);
        done(null, Object.assign({}, strings, ...added) as Strings);
      },
      (error: unknown) => {
        done(error);
      },
    );
  },
};

// ?lang=es (style guide, screenshots) wins, then the language chosen in Me on this device, then
// the device languages. Set on <html> at once, before its strings arrive (screen readers, CSS).
const firstLocale = pickLocale([
  ...(typeof location === 'undefined' ? [] : [new URLSearchParams(location.search).get('lang') ?? '']),
  ...(typeof localStorage === 'undefined' ? [] : [rememberedLocale()]),
  ...(typeof navigator === 'undefined' ? [] : navigator.languages),
]);
if (typeof document !== 'undefined') document.documentElement.lang = firstLocale;

/**
 * Settles once the first language is ready (at once for English): the app renders after it, so a
 * Spanish device never shows English first. If Spanish can't load, English stands in (fallbackLng).
 */
export const i18nReady: Promise<unknown> = i18n
  .use(lazyLocales)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en } },
    partialBundledLanguages: true,
    lng: firstLocale,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    returnNull: false,
  });

export default i18n;
