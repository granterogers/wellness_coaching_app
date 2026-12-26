import { afterEach, describe, expect, it, vi } from 'vitest';

function fakeContext(state: AudioContextState = 'running') {
  const oscillators: {
    frequency: { value: number };
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }[] = [];
  const gain = () => ({
    gain: {
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    connect: vi.fn((n: unknown) => n),
  });
  const resume = vi.fn(() => Promise.resolve());
  const Ctx = vi.fn(function (this: object) {
    Object.assign(this, {
      state,
      currentTime: 5,
      destination: {},
      resume,
      createGain: gain,
      createOscillator: () => {
        const o = {
          type: '',
          frequency: { value: 0 },
          connect: vi.fn((n: unknown) => n),
          start: vi.fn(),
          stop: vi.fn(),
        };
        oscillators.push(o);
        return o;
      },
    });
  });
  return { Ctx, oscillators, resume };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('chime', () => {
  it('sounds nothing until prepared on a tap', async () => {
    const f = fakeContext();
    vi.stubGlobal('AudioContext', f.Ctx);
    const { chime } = await import('./chime');
    chime();
    expect(f.Ctx).not.toHaveBeenCalled();
  });

  it('plays two soft tones a fifth apart, from one context made once', async () => {
    const f = fakeContext();
    vi.stubGlobal('AudioContext', f.Ctx);
    const { chime, prepareChime } = await import('./chime');
    prepareChime();
    prepareChime();
    chime();
    expect(f.Ctx).toHaveBeenCalledOnce();
    expect(f.oscillators.map((o) => o.frequency.value)).toEqual([528, 792]);
    expect(f.oscillators[0]?.start).toHaveBeenCalledWith(5);
    expect(f.oscillators[1]?.stop).toHaveBeenCalledWith(expect.closeTo(5 + 0.12 + 2.1, 5));
  });

  it('wakes a suspended context on the tap', async () => {
    const f = fakeContext('suspended');
    vi.stubGlobal('AudioContext', f.Ctx);
    const { prepareChime } = await import('./chime');
    prepareChime();
    expect(f.resume).toHaveBeenCalledOnce();
  });

  it('does nothing, and never throws, where Web Audio is missing', async () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const { chime, prepareChime } = await import('./chime');
    expect(() => {
      prepareChime();
      chime();
    }).not.toThrow();
  });
});
