import { afterEach, describe, expect, it, vi } from 'vitest';
import { canEncodeHere, encodeDemoVideo, unreadableKind } from './encodeVideo';

afterEach(() => {
  vi.unstubAllGlobals();
});

const opts = () => ({ room: null, onProgress: () => undefined, signal: new AbortController().signal });

describe('encodeDemoVideo', () => {
  it('without WebCodecs, says unsupported before loading anything', async () => {
    vi.stubGlobal('VideoEncoder', undefined);
    vi.stubGlobal('VideoDecoder', undefined);
    expect(canEncodeHere()).toBe(false);
    await expect(encodeDemoVideo(new Blob(['x']), opts())).resolves.toEqual({ problem: 'unsupported' });
  });

  it('needs both halves of WebCodecs', () => {
    vi.stubGlobal('VideoEncoder', vi.fn());
    vi.stubGlobal('VideoDecoder', undefined);
    expect(canEncodeHere()).toBe(false);
    vi.stubGlobal('VideoDecoder', vi.fn());
    expect(canEncodeHere()).toBe(true);
  });

  it('names a clip it can’t read when it is HEVC, and only then', () => {
    expect(unreadableKind('hevc')).toBe('hevc');
    expect(unreadableKind('vp9')).toBe('unsupported');
    expect(unreadableKind(null)).toBe('unsupported');
  });
});
