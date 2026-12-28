import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { PREFS_KEY } from '@/i18n';
import {
  applyTheme,
  rememberedAt,
  rememberPreferences,
  restorePreferences,
  syncPreferences,
} from './preferences';

const metas = () => [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];

beforeEach(() => {
  document.head.innerHTML =
    '<meta name="theme-color" content="light-bg" media="(prefers-color-scheme: light)">' +
    '<meta name="theme-color" content="dark-bg" media="(prefers-color-scheme: dark)">';
  document.documentElement.style.setProperty('--color-bg', 'forced-bg');
  localStorage.clear();
});

afterEach(async () => {
  applyTheme('system');
  await i18n.changeLanguage('en');
  history.replaceState(null, '', '/');
});

describe('preferences', () => {
  it('a chosen theme sets data-theme and the status-bar colour; the device setting puts both back', () => {
    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(metas().map((m) => m.content)).toEqual(['forced-bg', 'forced-bg']);
    applyTheme('system');
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(metas().map((m) => m.content)).toEqual(['light-bg', 'dark-bg']);
  });

  it('remembers the language and theme on this device and restores the theme at start-up', async () => {
    rememberPreferences({ locale: 'es', theme: 'light' });
    // Spanish loads as its own chunk, so the switch lands a moment later.
    await vi.waitFor(() => {
      expect(i18n.language).toBe('es');
    });
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')).toMatchObject({
      locale: 'es',
      theme: 'light',
    });
    applyTheme('system');
    restorePreferences();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('keeps what was remembered when only one of the two changes', () => {
    rememberPreferences({ theme: 'dark' });
    rememberPreferences({ locale: 'es' });
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')).toMatchObject({
      theme: 'dark',
      locale: 'es',
    });
  });

  it('records when the choice was made, so an older copy of the settings can be told apart', () => {
    expect(rememberedAt()).toBe(0);
    rememberPreferences({ theme: 'dark' }, 1234);
    expect(rememberedAt()).toBe(1234);
  });

  it('ignores anything unreadable', () => {
    localStorage.setItem('grw-prefs', '{not json');
    restorePreferences();
    localStorage.setItem('grw-prefs', JSON.stringify({ theme: 'neon', locale: 42 }));
    restorePreferences();
    localStorage.setItem('grw-prefs', 'null');
    restorePreferences();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it('an older copy of the account settings never undoes a newer choice on this device', async () => {
    rememberPreferences({ locale: 'es', theme: 'dark' }, 2000);
    syncPreferences({ locale: 'en', theme: 'light' }, 1000);
    await vi.waitFor(() => {
      expect(i18n.language).toBe('es');
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
    syncPreferences({ locale: 'en', theme: 'light' }, 3000);
    await vi.waitFor(() => {
      expect(i18n.language).toBe('en');
    });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(rememberedAt()).toBe(3000);
  });

  it('Español then English straight after, before Spanish lands, ends in English', async () => {
    rememberPreferences({ locale: 'es' }, 6000);
    syncPreferences({ locale: 'en', theme: 'system' }, 7000);
    await vi.waitFor(() => {
      expect(i18n.hasResourceBundle('es', 'translation')).toBe(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(i18n.language).toBe('en');
  });

  it('with a ?lang= link open, the account language does not replace it (the theme still applies)', async () => {
    await i18n.changeLanguage('es');
    history.replaceState(null, '', '/today?lang=es');
    syncPreferences({ locale: 'en', theme: 'dark' }, 5000);
    expect(i18n.language).toBe('es');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('finds the status-bar tags again when the page has replaced them', () => {
    applyTheme('dark');
    document.head.innerHTML = '<meta name="theme-color" content="fresh">';
    applyTheme('system');
    expect(metas().map((m) => m.content)).toEqual(['fresh']);
    applyTheme('dark');
    expect(metas().map((m) => m.content)).toEqual(['forced-bg']);
  });
});
