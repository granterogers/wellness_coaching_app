import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from 'i18next';
import { switchLanguage } from '@/i18n';
import { AppGuide, GUIDE_CAPTIONS, GUIDE_FILM, GUIDE_POSTER } from './AppGuide';

const FAILED = 'The video didn’t load. Check your connection and try again.';

/** /guide as opened from the email (a first page), or from a screen of the app before it. */
const show = ({ from }: { from?: string } = {}) =>
  render(
    <MemoryRouter initialEntries={from ? [from, '/guide'] : ['/guide']} initialIndex={from ? 1 : 0}>
      <Routes>
        <Route path="/guide" element={<AppGuide />} />
        <Route path="*" element={<p>Somewhere in the app</p>} />
      </Routes>
    </MemoryRouter>,
  );

const film = () => {
  const el = document.querySelector('video');
  if (!el) throw new Error('no video');
  return el;
};

afterEach(async () => {
  vi.restoreAllMocks();
  switchLanguage('en');
  await i18n.changeLanguage('en');
});

describe('the guide film page (/guide)', () => {
  it('shows the film from the app’s own site, with its poster, and says first that the voice is AI', () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'How the app works' })).toBeTruthy();
    const video = film();
    expect(video.getAttribute('src')).toBe(GUIDE_FILM);
    expect(video.getAttribute('poster')).toBe(GUIDE_POSTER);
    expect(GUIDE_FILM).toMatch(/^\/films\/[\w-]+\.mp4$/);
    expect(video.hasAttribute('controls')).toBe(true);
    expect(video.hasAttribute('playsinline')).toBe(true);
    expect(video.hidden).toBe(false);
    // Only the header is read until play: the film streams from the network, never in advance.
    expect(video.getAttribute('preload')).toBe('metadata');
    // Its words as a captions track too, off by default: they are already on screen in the film.
    const track = video.querySelector('track');
    expect(track?.getAttribute('src')).toBe(GUIDE_CAPTIONS);
    expect(track?.getAttribute('kind')).toBe('captions');
    expect(track?.getAttribute('srclang')).toBe('en');
    expect(track?.hasAttribute('default')).toBe(false);
    // The AI voice is said with the words, before the film (read before play).
    const voice = screen.getByText('Narrated by an AI voice.');
    expect(voice.compareDocumentPosition(video) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // English readers aren't told the film is in English.
    expect(screen.queryByText(/in English/)).toBeNull();
    // Nothing has failed: the panel is hidden and its status line is empty.
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('from the email, leads into the app', () => {
    show();
    expect(screen.getByRole('link', { name: 'Open the app' }).getAttribute('href')).toBe('/');
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('from a screen of the app, goes Back there', () => {
    show({ from: '/me' });
    expect(screen.queryByRole('link', { name: 'Open the app' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Somewhere in the app')).toBeTruthy();
  });

  it('names the page in the browser tab while it is open', () => {
    const before = document.title;
    const { unmount } = show();
    expect(document.title).toBe('How the app works · Grant Rogers Wellness');
    unmount();
    expect(document.title).toBe(before);
  });

  it('tells a Spanish reader plainly that the film and its subtitles are in English', async () => {
    switchLanguage('es');
    await i18n.loadLanguages('es');
    await i18n.changeLanguage('es');
    show({ from: '/me' });
    expect(screen.getByRole('heading', { level: 1, name: 'Cómo funciona la app' })).toBeTruthy();
    expect(screen.getByText('El vídeo y sus subtítulos están en inglés.')).toBeTruthy();
    expect(screen.getByText('Narrado por una voz de IA.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Volver' })).toBeTruthy();
  });

  it('when the film can’t load: a calm panel in its place, and Try again loads it again', () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    // jsdom doesn't count a video with controls as focusable, as browsers do: what is asked is checked.
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    show();
    fireEvent.error(film());
    expect(screen.getByRole('status').textContent).toBe(FAILED);
    expect(film().hidden).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(load).toHaveBeenCalledTimes(1);
    expect(film().hidden).toBe(false);
    expect(focus.mock.contexts.at(-1)).toBe(film());
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // A second failure shows the panel again.
    fireEvent.error(film());
    expect(screen.getByRole('status').textContent).toBe(FAILED);
  });

  it('offline, says the film needs a connection', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    show();
    fireEvent.error(film());
    expect(screen.getByRole('status').textContent).toBe('You’re offline. The video needs a connection.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('says so too when the load failed before the page listened (WebKit can be that quick)', () => {
    const own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'error');
    Object.defineProperty(HTMLMediaElement.prototype, 'error', {
      configurable: true,
      get: () => ({ code: 4, message: 'not found' }),
    });
    try {
      show();
      expect(screen.getByRole('status').textContent).toBe(FAILED);
    } finally {
      // Put back what was there, or take the fake away if the prototype had none of its own.
      if (own) Object.defineProperty(HTMLMediaElement.prototype, 'error', own);
      else Reflect.deleteProperty(HTMLMediaElement.prototype, 'error');
    }
  });
});
