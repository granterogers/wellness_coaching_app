import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEMO_AUDIO_BITRATE,
  DEMO_MAX_BYTES,
  DEMO_MAX_SECONDS,
  DEMO_SHORT_SIDE,
  DEMO_VIDEO_BITRATE,
  DEMO_VIDEO_BITRATE_MIN,
  demoCheck,
  demoEstimate,
  demoFits,
  demoFrameRate,
  demoRoom,
  demoSize,
  demoVideoBitrate,
  toVideoPath,
} from './demoVideo';

const COACH = '00000000-0000-4000-8000-0000000000c1';
const FILE = `${COACH}/00000000-0000-4000-8000-000000000071.mp4`;

describe('toVideoPath', () => {
  it('keeps only the app’s own names', () => {
    expect(toVideoPath(FILE)).toBe(FILE);
    for (const bad of [
      null,
      undefined,
      5,
      '',
      FILE.replace('.mp4', '.mov'),
      FILE.replace('.mp4', '.jpg'),
      `../${FILE}`,
      `${COACH}/../x.mp4`,
      FILE.toUpperCase(),
      `${FILE}?x=1`,
    ]) {
      expect(toVideoPath(bad)).toBeNull();
    }
  });
});

describe('demoSize', () => {
  it('brings 1080p landscape and portrait down to 720 on the short side', () => {
    expect(demoSize(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(demoSize(1080, 1920)).toEqual({ width: 720, height: 1280 });
    expect(demoSize(3840, 2160)).toEqual({ width: 1280, height: 720 });
  });
  it('never scales a small clip up, and keeps both sides even', () => {
    expect(demoSize(640, 360)).toEqual({ width: 640, height: 360 });
    expect(demoSize(641, 361)).toEqual({ width: 642, height: 362 });
    expect(demoSize(1440, 1080)).toEqual({ width: 960, height: 720 });
  });
  it('a clip with no size has none', () => {
    expect(demoSize(0, 720)).toEqual({ width: 0, height: 0 });
    expect(demoSize(Number.NaN, 720)).toEqual({ width: 0, height: 0 });
  });
  it('for any clip: the short side at most 720 (or its own), even sides, the shape kept', () => {
    fc.assert(
      fc.property(fc.integer({ min: 16, max: 8192 }), fc.integer({ min: 16, max: 8192 }), (w, h) => {
        const out = demoSize(w, h);
        expect(out.width % 2).toBe(0);
        expect(out.height % 2).toBe(0);
        expect(Math.min(out.width, out.height)).toBeLessThanOrEqual(
          Math.max(DEMO_SHORT_SIDE, Math.min(w, h) + 1),
        );
        // Portrait stays portrait, landscape stays landscape.
        if (w > h + 2) expect(out.width).toBeGreaterThanOrEqual(out.height);
        if (h > w + 2) expect(out.height).toBeGreaterThanOrEqual(out.width);
        // The aspect ratio within rounding of a pixel on each side.
        expect(Math.abs(out.width / out.height - w / h)).toBeLessThan(
          (w / h) * (2 / Math.min(out.width, out.height)) + 0.01,
        );
      }),
    );
  });
});

describe('demoVideoBitrate', () => {
  it('1 Mbps at 720p, less for fewer pixels, never under the floor', () => {
    expect(demoVideoBitrate(1280, 720)).toBe(DEMO_VIDEO_BITRATE);
    expect(demoVideoBitrate(720, 1280)).toBe(DEMO_VIDEO_BITRATE);
    expect(demoVideoBitrate(640, 360)).toBe(DEMO_VIDEO_BITRATE_MIN);
    expect(demoVideoBitrate(960, 540)).toBe(562_500);
  });
  it('stays within its bounds for any picture', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 4096 }), fc.integer({ min: 2, max: 4096 }), (w, h) => {
        const b = demoVideoBitrate(w, h);
        expect(b).toBeGreaterThanOrEqual(DEMO_VIDEO_BITRATE_MIN);
        expect(b).toBeLessThanOrEqual(DEMO_VIDEO_BITRATE);
      }),
    );
  });
});

describe('demoFrameRate', () => {
  it('halves a 60 fps clip to 30 and keeps 24, 25 and 30 as they are', () => {
    expect(demoFrameRate(59.94)).toBe(30);
    expect(demoFrameRate(60)).toBe(30);
    expect(demoFrameRate(30)).toBeNull();
    expect(demoFrameRate(29.97)).toBeNull();
    expect(demoFrameRate(25)).toBeNull();
    expect(demoFrameRate(null)).toBeNull();
    expect(demoFrameRate(0)).toBeNull();
    expect(demoFrameRate(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('demoEstimate', () => {
  it('a minute of 1080p is about 8 MB, three minutes fit under 30 MiB', () => {
    const minute = demoEstimate(60, 1920, 1080);
    expect(minute).toBe(Math.ceil((((DEMO_VIDEO_BITRATE + DEMO_AUDIO_BITRATE) * 60) / 8) * 1.02));
    expect(minute).toBeGreaterThan(7_500_000);
    expect(minute).toBeLessThan(9_000_000);
    expect(demoEstimate(DEMO_MAX_SECONDS, 3840, 2160)).toBeLessThan(DEMO_MAX_BYTES);
  });
});

describe('demoCheck', () => {
  it('takes a clip of up to three minutes that fits the room', () => {
    expect(demoCheck(60, 1920, 1080, null)).toBeNull();
    expect(demoCheck(DEMO_MAX_SECONDS, 1920, 1080, 100_000_000)).toBeNull();
  });
  it('turns away a longer clip, one with no length, and one with no room for it', () => {
    expect(demoCheck(DEMO_MAX_SECONDS + 1, 1920, 1080, null)).toBe('tooLong');
    expect(demoCheck(0, 1920, 1080, null)).toBe('tooLong');
    expect(demoCheck(Number.NaN, 1920, 1080, null)).toBe('tooLong');
    expect(demoCheck(60, 1920, 1080, 1_000_000)).toBe('noRoom');
    expect(demoCheck(60, 1920, 1080, 0)).toBe('noRoom');
  });
  it('anything it takes is estimated within the bucket’s limit', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.1, max: DEMO_MAX_SECONDS, noNaN: true }),
        fc.integer({ min: 16, max: 8192 }),
        fc.integer({ min: 16, max: 8192 }),
        (s, w, h) => {
          expect(demoCheck(s, w, h, null)).toBeNull();
          expect(demoEstimate(s, w, h)).toBeLessThanOrEqual(DEMO_MAX_BYTES);
        },
      ),
    );
  });
});

describe('demoFits and demoRoom', () => {
  it('an encoded file goes up within the limit and the room', () => {
    expect(demoFits(8_000_000, null)).toBeNull();
    expect(demoFits(8_000_000, 8_000_000)).toBeNull();
    expect(demoFits(8_000_001, 8_000_000)).toBe('noRoom');
    expect(demoFits(DEMO_MAX_BYTES + 1, null)).toBe('tooBig');
  });
  it('room left is never below none', () => {
    expect(demoRoom(100, 600)).toBe(500);
    expect(demoRoom(700, 600)).toBe(0);
  });
});
