import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import es from './locales/es.json';

export const SUPPORTED_LOCALES = ['en', 'es'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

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

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, es: { translation: es } },
  // ?lang=es (style guide, screenshots) wins over the device languages.
  lng: pickLocale([
    ...(typeof location === 'undefined' ? [] : [new URLSearchParams(location.search).get('lang') ?? '']),
    ...(typeof navigator === 'undefined' ? [] : navigator.languages),
  ]),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;
