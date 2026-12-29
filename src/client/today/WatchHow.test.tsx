import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from 'i18next';

const holdScreen = vi.fn(() => vi.fn());
vi.mock('@/adapters/wakeLock', () => ({ holdScreen: () => holdScreen() }));
type Progress = (share: number) => void;
const loadDemoVideo = vi.fn<(id: string, path: string, onProgress?: Progress) => Promise<unknown>>();
const forgetDemoVideo = vi.fn<(path: string) => Promise<void>>(() => Promise.resolve());
vi.mock('./demoVideo', () => ({
  loadDemoVideo: (id: string, path: string, onProgress?: Progress) => loadDemoVideo(id, path, onProgress),
  forgetDemoVideo: (path: string) => forgetDemoVideo(path),
}));
const audio = Object.assign(new EventTarget(), { pause: vi.fn() });
vi.mock('@/adapters/player', () => ({ player: () => audio }));

const { WatchHow } = await import('./WatchHow');

const revoke = vi.fn<(url: string) => void>();
let canPlay = 'probably';
const play = vi.fn(() => Promise.resolve());
const pause = vi.fn();

beforeEach(async () => {
  loadDemoVideo.mockReset();
  forgetDemoVideo.mockClear();
  audio.pause.mockClear();
  revoke.mockClear();
  play.mockClear();
  pause.mockClear();
  canPlay = 'probably';
  URL.revokeObjectURL = revoke;
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(() => canPlay as CanPlayTypeResult);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause);
  await i18n.changeLanguage('en');
});
afterEach(() => {
  vi.restoreAllMocks();
});

const show = () => render(<WatchHow practiceId="p1" videoPath="c/v.mp4" title="Cat-cow" />);
const watch = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Watch how: Cat-cow' }));
};
/** A promise and the way to settle it. */
function later<T>() {
  let settle!: (v: T) => void;
  const promise = new Promise<T>((r) => (settle = r));
  return { promise, settle };
}

describe('WatchHow', () => {
  it('downloads nothing until tapped, then says how far the download has come', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const answer = later<unknown>();
    let progress: Progress | undefined;
    loadDemoVideo.mockImplementation((_id, _path, onProgress) => {
      progress = onProgress;
      return answer.promise;
    });
    show();
    expect(loadDemoVideo).not.toHaveBeenCalled();
    watch();
    const row = screen.getByRole('button', { name: 'Getting the video…' });
    expect(row).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('region', { name: 'Demo video' })).toHaveAttribute('aria-busy', 'true');
    // Its length unknown, the ring shimmers; then it fills.
    expect(row.querySelector('.guide-video-ring')).toHaveAttribute('data-unknown', 'true');
    act(() => progress?.(0.4));
    expect(row.querySelector('.guide-video-ring-fill')).toHaveAttribute('stroke-dashoffset', '60');
    await act(async () => {
      answer.settle({ kind: 'ready', url: 'blob:v' });
      await answer.promise;
    });
    // The tapped row has gone: the video is given its focus (jsdom can't focus a video itself).
    const video = screen.getByLabelText('Cat-cow: how it’s done');
    expect(focus.mock.contexts).toContain(video);
    expect(play).toHaveBeenCalledOnce();
  });

  it('says plainly when the device can’t play it, downloading nothing', () => {
    canPlay = '';
    show();
    watch();
    expect(loadDemoVideo).not.toHaveBeenCalled();
    const said = screen.getByText('This device can’t play the video. The steps are below.');
    expect(said).toHaveFocus();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says so when the practice has no video any more, and moves focus to the line', async () => {
    loadDemoVideo.mockResolvedValue({ kind: 'none' });
    show();
    watch();
    const said = await screen.findByText('There’s no video for this practice now.');
    expect(said).toHaveAttribute('role', 'status');
    expect(said).toHaveFocus();
  });

  it('lets go of a video that arrives after the sheet has closed', async () => {
    const answer = later<unknown>();
    loadDemoVideo.mockReturnValue(answer.promise);
    const { unmount } = show();
    watch();
    unmount();
    await act(async () => {
      answer.settle({ kind: 'ready', url: 'blob:late' });
      await answer.promise;
    });
    expect(revoke).toHaveBeenCalledWith('blob:late');
  });

  it('offers Try again with its own glyph after a failure', async () => {
    loadDemoVideo.mockResolvedValue({ kind: 'failed' });
    show();
    watch();
    const again = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByText('The video didn’t load. Try again in a moment.')).toBeInTheDocument();
    expect(again.querySelector('path')?.getAttribute('d')).toMatch(/^M18\.5/);
  });

  it('forgets the kept copy only when it won’t decode, and only once', async () => {
    loadDemoVideo.mockResolvedValue({ kind: 'ready', url: 'blob:v' });
    show();
    watch();
    const fail = async (code: number) => {
      const video = await screen.findByLabelText('Cat-cow: how it’s done');
      Object.defineProperty(video, 'error', { value: { code }, configurable: true });
      fireEvent.error(video);
      fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    };
    // MEDIA_ERR_NETWORK, then MEDIA_ERR_DECODE twice.
    await fail(2);
    expect(forgetDemoVideo).not.toHaveBeenCalled();
    await fail(3);
    await fail(3);
    expect(forgetDemoVideo).toHaveBeenCalledOnce();
    expect(forgetDemoVideo).toHaveBeenCalledWith('c/v.mp4');
  });

  it('pauses the recording as it plays, and pauses itself when the recording starts', async () => {
    loadDemoVideo.mockResolvedValue({ kind: 'ready', url: 'blob:v' });
    show();
    watch();
    const video = await screen.findByLabelText('Cat-cow: how it’s done');
    fireEvent.play(video);
    expect(audio.pause).toHaveBeenCalled();
    pause.mockClear();
    act(() => {
      audio.dispatchEvent(new Event('play'));
    });
    expect(pause).toHaveBeenCalled();
  });
});
