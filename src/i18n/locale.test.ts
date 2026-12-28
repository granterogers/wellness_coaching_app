import { describe, expect, it, vi } from 'vitest';
import { formatLocale } from './index';

describe('locales', () => {
  it('formats dates in British English and neutral Spanish', () => {
    expect(formatLocale('en')).toBe('en-GB');
    expect(formatLocale('es')).toBe('es');
  });

  it('starts in the language chosen on this device', async () => {
    localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    vi.resetModules();
    const fresh = await import('./index');
    await fresh.i18nReady; // Spanish is its own chunk, ready before the app renders
    expect(fresh.default.language).toBe('es');
    expect(fresh.default.t('tabs.today')).toBe('Hoy');
    localStorage.clear();
  });

  it('strings added before Spanish loads (the coach’s) arrive with it, and Spanish still loads whole', async () => {
    vi.resetModules();
    const fresh = await import('./index');
    await fresh.i18nReady;
    fresh.addStrings('en', { extra: { hello: 'Hello' } });
    fresh.addStrings('es', { extra: { hello: 'Hola' } });
    expect(fresh.default.t('extra.hello')).toBe('Hello');
    await fresh.default.changeLanguage('es');
    expect(fresh.default.t('extra.hello')).toBe('Hola');
    expect(fresh.default.t('tabs.today')).toBe('Hoy');
    // Once Spanish is loaded, later strings go straight in.
    fresh.addStrings('es', { later: { word: 'Luego' } });
    expect(fresh.default.t('later.word')).toBe('Luego');
  });

  it('ignores a remembered language it cannot read, and follows the device', async () => {
    localStorage.setItem('grw-prefs', '{broken');
    vi.resetModules();
    const fallback = await import('./index');
    expect(fallback.default.language).toBe('en'); // jsdom's device language is en-US
    localStorage.clear();
  });
});
