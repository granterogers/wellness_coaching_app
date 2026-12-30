import { afterEach, describe, expect, it, vi } from 'vitest';
import { RECORDING_MAX_BYTES } from '@/shared/library';
import { micProblem, RECORD_BITRATES, RECORD_MAX_S, recordSupport, takeFits } from './recordAudio';

const canEncodeAudio = vi.fn<(codec: string, o: { quality: { bitrate: number } }) => Promise<boolean>>();
vi.mock('mediabunny', () => ({
  canEncodeAudio: (codec: string, o: { quality: { bitrate: number } }) => canEncodeAudio(codec, o),
  Quality: class {
    bitrate: number;
    constructor(o: { bitrate: number }) {
      this.bitrate = o.bitrate;
    }
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  canEncodeAudio.mockReset();
});

function withMic() {
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
}

describe('recordSupport', () => {
  it('needs a microphone first', async () => {
    vi.stubGlobal('navigator', {});
    expect(await recordSupport()).toEqual({ ok: false, why: 'no-mic' });
    expect(canEncodeAudio).not.toHaveBeenCalled();
  });

  it('needs WebCodecs', async () => {
    withMic();
    vi.stubGlobal('AudioEncoder', undefined);
    expect(await recordSupport()).toEqual({ ok: false, why: 'no-aac' });
  });

  it('takes the first bitrate the browser encodes as AAC', async () => {
    withMic();
    vi.stubGlobal('AudioEncoder', vi.fn());
    canEncodeAudio.mockImplementation((_c, o) => Promise.resolve(o.quality.bitrate >= 96_000));
    expect(await recordSupport()).toEqual({ ok: true, bitrate: 96_000 });
    expect(canEncodeAudio.mock.calls.map((c) => [c[0], c[1].quality.bitrate])).toEqual(
      RECORD_BITRATES.map((b) => ['aac', b]),
    );
  });

  it('says no when no bitrate works, or the check fails', async () => {
    withMic();
    vi.stubGlobal('AudioEncoder', vi.fn());
    canEncodeAudio.mockResolvedValue(false);
    expect(await recordSupport()).toEqual({ ok: false, why: 'no-aac' });
    canEncodeAudio.mockRejectedValue(new Error('no'));
    expect(await recordSupport()).toEqual({ ok: false, why: 'no-aac' });
  });
});

describe('micProblem', () => {
  it('names why the microphone did not open', () => {
    const e = (name: string) => new DOMException('x', name);
    expect(micProblem(e('NotAllowedError'))).toBe('denied');
    expect(micProblem(e('SecurityError'))).toBe('denied');
    expect(micProblem(e('NotFoundError'))).toBe('missing');
    expect(micProblem(e('OverconstrainedError'))).toBe('missing');
    expect(micProblem(e('NotReadableError'))).toBe('busy');
    expect(micProblem(e('AbortError'))).toBe('busy');
    expect(micProblem(new TypeError('x'))).toBe('failed');
    expect(micProblem('nope')).toBe('failed');
  });
});

describe('takeFits', () => {
  it('keeps to the bucket and the room left', () => {
    expect(takeFits(1000, null)).toBeNull();
    expect(takeFits(1000, 1000)).toBeNull();
    expect(takeFits(1001, 1000)).toBe('room');
    expect(takeFits(RECORDING_MAX_BYTES, null)).toBeNull();
    expect(takeFits(RECORDING_MAX_BYTES + 1, null)).toBe('size');
    expect(takeFits(RECORDING_MAX_BYTES + 1, 0)).toBe('size');
  });

  it('an hour at the highest bitrate fits the bucket', () => {
    const most = Math.max(...RECORD_BITRATES);
    // The bitrate, plus a generous 2% for the container.
    expect((RECORD_MAX_S * most * 1.02) / 8).toBeLessThan(RECORDING_MAX_BYTES);
  });
});
