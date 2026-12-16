import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import es from './locales/es.json';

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

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, es: { translation: es } },
  // ?lang=es (style guide, screenshots) wins, then the language chosen in Me on this device, then
  // the device languages.
  lng: pickLocale([
    ...(typeof location === 'undefined' ? [] : [new URLSearchParams(location.search).get('lang') ?? '']),
    ...(typeof localStorage === 'undefined' ? [] : [rememberedLocale()]),
    ...(typeof navigator === 'undefined' ? [] : navigator.languages),
  ]),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;
