import { describe, expect, it } from 'vitest';
import i18n, { pickLocale } from './index';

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
});
