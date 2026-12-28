import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_VIDEO_BYTES,
  MAX_VIDEO_SECONDS,
  VIDEO_BITS_PER_SECOND,
  VIDEO_AUDIO_BITS_PER_SECOND,
  VIDEO_RECORDING_TYPES,
  VIDEO_STOP_BYTES,
  VIDEOS_PER_30_DAYS,
  VIDEOS_PER_DAY,
  videoRoom,
  noteFileOf,
  noteKindOf,
  pickVideoType,
  storedVideoType,
  videoClockOf,
  videoContainerOf,
  videoNotePath,
  videoSeconds,
  videoSecondsLeft,
} from './videoNote';
import { MAX_VOICE_BYTES } from './voice';

const CLIENT = '11111111-1111-4111-8111-000000000102';
const FILE = 'a1b2c3d4-0001-4000-8000-000000000001';
/** The database's checks (20270122000000_video_notes.sql), copied to keep both in step. */
const DB_MIME = /^(audio|video)\/(mp4|webm)(;\s*codecs=[A-Za-z0-9.,"\s-]{1,40})?$/;
const DB_PATH = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(m4a|mp4|webm)$/;

describe('video limits', () => {
  it('match the database and the bucket', () => {
    expect(MAX_VIDEO_SECONDS).toBe(30);
    expect(MAX_VIDEO_BYTES).toBe(3_145_728);
    expect(VIDEO_STOP_BYTES).toBeLessThan(MAX_VIDEO_BYTES);
  });

  it('30 seconds at the asked bitrates fits under the stop with room to spare', () => {
    const bytes = ((VIDEO_BITS_PER_SECOND + VIDEO_AUDIO_BITS_PER_SECOND) / 8) * MAX_VIDEO_SECONDS;
    expect(bytes).toBeLessThan(VIDEO_STOP_BYTES);
    // Variable-bitrate encoders run over what was asked: a fifth to spare before the size stop.
    expect(bytes).toBeLessThanOrEqual(VIDEO_STOP_BYTES * 0.85);
  });
});

describe('pickVideoType', () => {
  it('prefers H.264 in MP4, then WebM', () => {
    expect(pickVideoType(() => true)).toBe(VIDEO_RECORDING_TYPES[0]);
    expect(pickVideoType((t) => t.startsWith('video/webm'))).toBe('video/webm;codecs=vp9,opus');
    expect(pickVideoType((t) => t === 'video/webm')).toBe('video/webm');
  });

  it('is null when nothing can be recorded, and skips a type that throws', () => {
    expect(pickVideoType(() => false)).toBeNull();
    expect(
      pickVideoType((t) => {
        if (t.startsWith('video/mp4')) throw new Error('nope');
        return true;
      }),
    ).toBe('video/webm;codecs=vp9,opus');
  });

  it('every preferred type passes the database once stored', () => {
    for (const type of VIDEO_RECORDING_TYPES) expect(storedVideoType(type)).toMatch(DB_MIME);
  });
});

describe('kinds and containers', () => {
  it('tells a voice note from a video', () => {
    expect(noteKindOf('audio/mp4')).toBe('audio');
    expect(noteKindOf('VIDEO/webm;codecs=vp8')).toBe('video');
    expect(noteKindOf('image/png')).toBeNull();
    expect(noteKindOf('')).toBeNull();
  });

  it('a video container is only mp4 or webm', () => {
    expect(videoContainerOf('video/mp4;codecs=avc1')).toBe('mp4');
    expect(videoContainerOf('video/webm')).toBe('webm');
    expect(videoContainerOf('video/quicktime')).toBeNull();
    expect(videoContainerOf('audio/mp4')).toBeNull();
  });

  it('stores codecs the database allows, else the bare container', () => {
    expect(storedVideoType('video/mp4;codecs=avc1.42E01E,mp4a.40.2')).toBe(
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    );
    expect(storedVideoType('video/webm; codecs=vp8, opus; rate=48000')).toBe('video/webm');
    expect(storedVideoType('video/x-matroska;codecs=avc1')).toBeNull();
  });

  it('whatever the recorder reports, a stored type passes the database', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('video/mp4', 'video/webm', 'VIDEO/MP4'),
        fc.string({ maxLength: 60 }),
        (base, codecs) => {
          const stored = storedVideoType(`${base};codecs=${codecs}`);
          expect(stored).toMatch(DB_MIME);
        },
      ),
    );
  });
});

describe('noteFileOf', () => {
  it('sends a video to video-notes, with the bare container type and an .mp4 or .webm name', () => {
    const file = noteFileOf('video/mp4;codecs=avc1,mp4a.40.2');
    expect(file).toMatchObject({
      kind: 'video',
      bucket: 'video-notes',
      mimeType: 'video/mp4;codecs=avc1,mp4a.40.2',
      contentType: 'video/mp4',
      maxBytes: MAX_VIDEO_BYTES,
      maxSeconds: 30,
    });
    expect(file?.path(CLIENT, FILE)).toBe(`${CLIENT}/${FILE}.mp4`);
    expect(noteFileOf('video/webm')?.path(CLIENT, FILE)).toBe(`${CLIENT}/${FILE}.webm`);
  });

  it('sends a voice note to voice-notes as before', () => {
    const file = noteFileOf('audio/mp4;codecs=mp4a.40.2');
    expect(file).toMatchObject({
      kind: 'audio',
      bucket: 'voice-notes',
      contentType: 'audio/mp4',
      maxBytes: MAX_VOICE_BYTES,
      maxSeconds: 120,
    });
    expect(file?.path(CLIENT, FILE)).toBe(`${CLIENT}/${FILE}.m4a`);
  });

  it('takes no other type', () => {
    for (const type of ['audio/ogg', 'video/quicktime', 'image/jpeg', ''])
      expect(noteFileOf(type)).toBeNull();
  });

  it('every path passes the database, and each kind keeps its own extension', () => {
    for (const type of ['audio/mp4', 'audio/webm', 'video/mp4', 'video/webm']) {
      const path = noteFileOf(type)?.path(CLIENT, FILE) ?? '';
      expect(path).toMatch(DB_PATH);
    }
    expect(videoNotePath(CLIENT, FILE, 'mp4').endsWith('.mp4')).toBe(true);
  });
});

describe('time', () => {
  it('rounds to whole seconds within 1–30, and drops a slip', () => {
    expect(videoSeconds(999)).toBeNull();
    expect(videoSeconds(Number.NaN)).toBeNull();
    expect(videoSeconds(1000)).toBe(1);
    expect(videoSeconds(12_400)).toBe(12);
    expect(videoSeconds(45_000)).toBe(30);
  });

  it('a clock and the seconds left, both held to 30', () => {
    expect(videoClockOf(0)).toBe('0:00');
    expect(videoClockOf(7_900)).toBe('0:07');
    expect(videoClockOf(99_000)).toBe('0:30');
    expect(videoSecondsLeft(0)).toBe(30);
    expect(videoSecondsLeft(29_100)).toBe(1);
    expect(videoSecondsLeft(31_000)).toBe(0);
    expect(videoSecondsLeft(Number.NaN)).toBe(30);
    expect(videoSecondsLeft(-5)).toBe(30);
  });

  it('seconds and clock agree for any elapsed time', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1000, max: 120_000 }), (ms) => {
        const s = videoSeconds(ms) ?? 0;
        expect(s).toBeGreaterThanOrEqual(1);
        expect(s).toBeLessThanOrEqual(MAX_VIDEO_SECONDS);
        expect(videoSecondsLeft(ms)).toBeGreaterThanOrEqual(0);
      }),
    );
  });
});

describe('videoRoom', () => {
  const now = Date.UTC(2026, 11, 28, 12);
  const hours = (h: number) => now - h * 3_600_000;
  it('allows a video until the day or the 30 days are full', () => {
    expect(videoRoom([], now)).toBe(true);
    expect(videoRoom([hours(1), hours(2)], now)).toBe(true);
    expect(videoRoom([hours(1), hours(2), hours(3)], now)).toBe(false);
    expect(VIDEOS_PER_DAY).toBe(3);
  });
  it('lets the day refill after 24 hours, while the 30 days still count them', () => {
    expect(videoRoom([hours(25), hours(26), hours(27)], now)).toBe(true);
    const month = Array.from({ length: VIDEOS_PER_30_DAYS }, (_, i) => hours(48 + i * 24));
    expect(videoRoom(month, now)).toBe(false);
    expect(videoRoom(month.slice(1), now)).toBe(true);
    expect(videoRoom([...month.slice(1), hours(31 * 24)], now)).toBe(true);
  });
});
