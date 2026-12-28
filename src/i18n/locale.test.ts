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

  it('Español then English before Spanish lands ends in English', async () => {
    vi.resetModules();
    const fresh = await import('./index');
    await fresh.i18nReady;
    fresh.switchLanguage('es');
    fresh.switchLanguage('en');
    await fresh.default.loadLanguages('es');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fresh.default.language).toBe('en');
    expect(fresh.default.t('tabs.today')).toBe('Today');
  });

  it('strings added before Spanish loads are merged deep, never replacing a whole section', async () => {
    vi.resetModules();
    const fresh = await import('./index');
    await fresh.i18nReady;
    fresh.addStrings('es', { tabs: { extra: 'Extra' } });
    fresh.switchLanguage('es');
    await vi.waitFor(() => {
      expect(fresh.default.language).toBe('es');
    });
    expect(fresh.default.t('tabs.extra')).toBe('Extra');
    expect(fresh.default.t('tabs.today')).toBe('Hoy');
  });

  it('if Spanish can’t load, the app says English, as the screen does', async () => {
    localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    vi.resetModules();
    vi.doMock('./locales/es.json', () => {
      throw new Error('offline');
    });
    const fresh = await import('./index');
    await fresh.i18nReady;
    await vi.waitFor(() => {
      expect(fresh.default.language).toBe('en');
    });
    expect(document.documentElement.lang).toBe('en');
    expect(fresh.default.t('tabs.today')).toBe('Today');
    vi.doUnmock('./locales/es.json');
    localStorage.clear();
  });

  it('ignores a remembered language it cannot read, and follows the device', async () => {
    localStorage.setItem('grw-prefs', '{broken');
    vi.resetModules();
    const fallback = await import('./index');
    expect(fallback.default.language).toBe('en'); // jsdom's device language is en-US
    localStorage.clear();
  });
});
