import { describe, expect, it, vi } from 'vitest';
import i18n, { formatLocale, pickLocale } from './index';

describe('i18n', () => {
  it('sets <html lang> for the first language, not only on later switches', () => {
    expect(document.documentElement.lang).toBe(i18n.language);
  });

  it('keeps <html lang> in step when the language changes', async () => {
    await i18n.changeLanguage('es');
    expect(document.documentElement.lang).toBe('es');
    await i18n.changeLanguage('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('picks the first supported base language, falling back to English', () => {
    expect(pickLocale(['', 'es-MX', 'en-GB'])).toBe('es');
    expect(pickLocale(['fr-FR', 'en-US'])).toBe('en');
    expect(pickLocale(['de'])).toBe('en');
  });

  it('formats dates in British English and neutral Spanish', () => {
    expect(formatLocale('en')).toBe('en-GB');
    expect(formatLocale('es')).toBe('es');
  });

  it('starts in the language chosen on this device, and ignores anything unreadable', async () => {
    localStorage.setItem('grw-prefs', JSON.stringify({ locale: 'es' }));
    vi.resetModules();
    const fresh = await import('./index');
    expect(fresh.default.language).toBe('es');
    localStorage.setItem('grw-prefs', '{broken');
    vi.resetModules();
    const fallback = await import('./index');
    expect(['en', 'es']).toContain(fallback.default.language);
    localStorage.clear();
  });
});
