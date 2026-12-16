import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  clockOf,
  containerOf,
  extensionOf,
  MAX_VOICE_SECONDS,
  pickRecordingType,
  RECORDING_TYPES,
  ROW_FRESH_MS,
  rowIsFresh,
  storedType,
  voiceNotePath,
  voiceSeconds,
} from './voice';

const STORED = /^audio\/(mp4|webm)(;\s*codecs=[A-Za-z0-9.,"\s-]{1,40})?$/;

describe('pickRecordingType', () => {
  it('prefers AAC in MP4, which every iPhone plays', () => {
    expect(pickRecordingType(() => true)).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(pickRecordingType((t) => t === 'audio/mp4')).toBe('audio/mp4');
  });

  it('falls back to Opus in WebM, and to nothing when neither is recordable', () => {
    expect(pickRecordingType((t) => t.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus');
    expect(pickRecordingType((t) => t === 'audio/webm')).toBe('audio/webm');
    expect(pickRecordingType(() => false)).toBeNull();
  });

  it('treats a browser that throws for a type as unable to record it', () => {
    expect(
      pickRecordingType((t) => {
        if (t.startsWith('audio/mp4')) throw new Error('no');
        return true;
      }),
    ).toBe('audio/webm;codecs=opus');
  });

  it('always picks the most preferred supported type', () => {
    fc.assert(
      fc.property(fc.subarray([...RECORDING_TYPES]), (supported) => {
        const picked = pickRecordingType((t) => supported.includes(t as (typeof RECORDING_TYPES)[number]));
        expect(picked).toBe(RECORDING_TYPES.find((t) => supported.includes(t)) ?? null);
      }),
    );
  });
});

describe('storedType and containers', () => {
  it('keeps the real type the recorder reports', () => {
    expect(storedType('audio/mp4;codecs=mp4a.40.2')).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(storedType('audio/webm;codecs=opus')).toBe('audio/webm;codecs=opus');
    expect(storedType('audio/mp4')).toBe('audio/mp4');
  });

  it('falls back to the bare container when the codecs would fail the database check', () => {
    expect(storedType('audio/webm; codecs=opus; rate=48000')).toBe('audio/webm');
    expect(storedType('AUDIO/MP4')).toBe('audio/mp4');
  });

  it('refuses a container the bucket does not take', () => {
    expect(storedType('audio/ogg;codecs=opus')).toBeNull();
    expect(storedType('')).toBeNull();
    expect(containerOf('video/mp4')).toBeNull();
  });

  it('anything it returns passes the database check and matches its extension', () => {
    fc.assert(
      fc.property(fc.string(), (codecs) => {
        for (const base of ['audio/mp4', 'audio/webm']) {
          const stored = storedType(`${base};codecs=${codecs}`);
          expect(stored).not.toBeNull();
          expect(stored).toMatch(STORED);
          const container = containerOf(stored ?? '');
          expect(container).toBe(base === 'audio/mp4' ? 'mp4' : 'webm');
        }
      }),
    );
  });

  it('builds the path the database and storage policies expect', () => {
    const client = '11111111-1111-4111-8111-111111111111';
    const file = '22222222-2222-4222-8222-222222222222';
    expect(voiceNotePath(client, file, 'mp4')).toBe(`${client}/${file}.m4a`);
    expect(voiceNotePath(client, file, 'webm')).toBe(`${client}/${file}.webm`);
    expect(extensionOf('mp4')).toBe('m4a');
  });
});

describe('voiceSeconds and clockOf', () => {
  it('drops a recording under a second, and caps at two minutes', () => {
    expect(voiceSeconds(400)).toBeNull();
    expect(voiceSeconds(Number.NaN)).toBeNull();
    expect(voiceSeconds(1000)).toBe(1);
    expect(voiceSeconds(7400)).toBe(7);
    expect(voiceSeconds(119_600)).toBe(120);
    expect(voiceSeconds(200_000)).toBe(MAX_VOICE_SECONDS);
  });

  it('is always within the database range when kept', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e7, noNaN: true }), (ms) => {
        const s = voiceSeconds(ms);
        if (s !== null) {
          expect(Number.isInteger(s)).toBe(true);
          expect(s).toBeGreaterThanOrEqual(1);
          expect(s).toBeLessThanOrEqual(120);
        }
      }),
    );
  });

  it('shows minutes and seconds, stopping at 2:00', () => {
    expect(clockOf(0)).toBe('0:00');
    expect(clockOf(7900)).toBe('0:07');
    expect(clockOf(102_000)).toBe('1:42');
    expect(clockOf(500_000)).toBe('2:00');
    expect(clockOf(-5)).toBe('0:00');
  });
});

describe('rowIsFresh', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  it('counts a row as fresh for 45 minutes, leaving a margin before the hour', () => {
    expect(rowIsFresh(new Date(now.getTime() - ROW_FRESH_MS + 1).toISOString(), now)).toBe(true);
    expect(rowIsFresh(new Date(now.getTime() - ROW_FRESH_MS).toISOString(), now)).toBe(false);
    expect(rowIsFresh('not a date', now)).toBe(false);
  });
});
