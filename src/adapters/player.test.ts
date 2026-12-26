import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetPlayer, player, stopPlayer, unlockPlayer } from './player';

afterEach(() => {
  vi.restoreAllMocks();
  forgetPlayer();
});

describe('player', () => {
  it('is one element, never in the page', () => {
    const el = player();
    expect(el).toBeInstanceOf(HTMLAudioElement);
    expect(player()).toBe(el);
    expect(el?.isConnected).toBe(false);
  });

  it('a tap loads it while empty, so iOS lets it play when the file arrives', () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    unlockPlayer();
    expect(load).toHaveBeenCalledOnce();
    const el = player();
    el?.setAttribute('src', 'blob:x');
    unlockPlayer(); // already playing something: left alone
    expect(load).toHaveBeenCalledOnce();
  });

  it('stopping pauses it and lets go of the file', () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    stopPlayer(); // nothing made yet: nothing to do
    expect(pause).not.toHaveBeenCalled();
    const el = player();
    el?.setAttribute('src', 'blob:x');
    stopPlayer();
    expect(pause).toHaveBeenCalledOnce();
    expect(el?.getAttribute('src')).toBeNull();
    expect(load).toHaveBeenCalledOnce();
  });
});
