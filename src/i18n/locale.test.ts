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
    expect(fresh.default.language).toBe('es');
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
