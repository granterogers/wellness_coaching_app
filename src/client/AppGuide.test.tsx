import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import '@/i18n';
import i18n from 'i18next';
import { switchLanguage } from '@/i18n';
import { AppGuide, GUIDE_CAPTIONS, GUIDE_FILM, GUIDE_POSTER } from './AppGuide';

const show = () =>
  render(
    <MemoryRouter>
      <AppGuide />
    </MemoryRouter>,
  );

afterEach(async () => {
  switchLanguage('en');
  await i18n.changeLanguage('en');
});

describe('the guide film page (/guide)', () => {
  it('shows the film from the app’s own site, with its poster, and says the voice is AI', () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'How the app works' })).toBeTruthy();
    const video = document.querySelector('video');
    expect(video?.getAttribute('src')).toBe(GUIDE_FILM);
    expect(video?.getAttribute('poster')).toBe(GUIDE_POSTER);
    expect(GUIDE_FILM).toMatch(/^\/films\/[\w-]+\.mp4$/);
    expect(video?.hasAttribute('controls')).toBe(true);
    expect(video?.hasAttribute('playsinline')).toBe(true);
    // Only the header is read until play: the film streams from the network, never in advance.
    expect(video?.getAttribute('preload')).toBe('metadata');
    // Its words as a captions track too, off by default: they are already on screen in the film.
    const track = video?.querySelector('track');
    expect(track?.getAttribute('src')).toBe(GUIDE_CAPTIONS);
    expect(track?.getAttribute('kind')).toBe('captions');
    expect(track?.getAttribute('srclang')).toBe('en');
    expect(track?.hasAttribute('default')).toBe(false);
    expect(screen.getByText('The narration is an AI voice.')).toBeTruthy();
    // English readers aren't told the film is in English.
    expect(screen.queryByText(/in English/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Open the app' }).getAttribute('href')).toBe('/');
  });

  it('names the page in the browser tab while it is open', () => {
    const before = document.title;
    const { unmount } = show();
    expect(document.title).toBe('How the app works · Grant Rogers Wellness');
    unmount();
    expect(document.title).toBe(before);
  });

  it('tells a Spanish reader plainly that the film is in English, with English subtitles', async () => {
    switchLanguage('es');
    await i18n.loadLanguages('es');
    await i18n.changeLanguage('es');
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'Cómo funciona la app' })).toBeTruthy();
    expect(screen.getByText('El vídeo está en inglés, con subtítulos en inglés.')).toBeTruthy();
    expect(screen.getByText('La narración es una voz de IA.')).toBeTruthy();
  });

  it('says calmly when the film can’t load', () => {
    show();
    const video = document.querySelector('video');
    if (!video) throw new Error('no video');
    fireEvent.error(video);
    expect(screen.getByRole('status').textContent).toBe(
      'The video didn’t load. Check your connection and try again.',
    );
  });

  it('says so too when the load failed before the page listened (WebKit can be that quick)', () => {
    const had = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'error');
    Object.defineProperty(HTMLMediaElement.prototype, 'error', {
      configurable: true,
      get: () => ({ code: 4, message: 'not found' }),
    });
    try {
      show();
      expect(screen.getByRole('status').textContent).toBe(
        'The video didn’t load. Check your connection and try again.',
      );
    } finally {
      if (had) Object.defineProperty(HTMLMediaElement.prototype, 'error', had);
    }
  });
});
