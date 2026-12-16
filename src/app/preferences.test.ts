import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import i18n, { PREFS_KEY } from '@/i18n';
import { applyTheme, rememberedAt, rememberPreferences, restorePreferences } from './preferences';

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

  it('remembers the language and theme on this device and restores the theme at start-up', () => {
    rememberPreferences({ locale: 'es', theme: 'light' });
    expect(i18n.language).toBe('es');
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
});
