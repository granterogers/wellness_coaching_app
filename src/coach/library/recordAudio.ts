import { RECORDING_MAX_BYTES } from '@/shared/library';
import { LEVEL_WINDOW_S, rms, soundBounds, type Bounds } from './silence';

/**
 * A practice's recording made in the coach's browser (DECISIONS 2026-12-30): the microphone's sound,
 * mono at 48 kHz, made AAC in an M4A as it is recorded (Mediabunny over WebCodecs, loaded only here,
 * never in the client's bundle), so the file plays on every client's phone, iPhones included, and
 * nothing larger than the file is held in memory. The sound never leaves the computer until the
 * coach keeps it and saves the practice.
 *
 * AAC encoding is the browser's own (WebCodecs' AudioEncoder): Chrome and Edge on a Mac or Windows
 * and Safari 26 on a Mac have it; Chrome on Linux and Firefox don't, and are told so plainly before
 * the microphone is asked for.
 */

/** The bitrates tried, best first that every client's phone plays well: speech is clear at 64 kbps
 * mono; Windows' encoder takes 96 kbps and up only. */
export const RECORD_BITRATES = [64_000, 96_000] as const;
export const RECORD_SAMPLE_RATE = 48_000;
/** A recording stops by itself at an hour: about 29 MB at 64 kbps, 43 MB at 96, under the bucket's 50 MiB. */
export const RECORD_MAX_S = 60 * 60;

export type Support =
  | { ok: true; bitrate: number }
  /** No microphone access in this browser (or the page isn't secure). */
  | { ok: false; why: 'no-mic' }
  /** The browser can't make AAC (Chrome on Linux, Firefox), or WebCodecs is missing. */
  | { ok: false; why: 'no-aac' };

type Mediabunny = typeof import('mediabunny');
let mb: Promise<Mediabunny> | null = null;
/** Mediabunny, loaded once, on the first use (its own chunk, outside the precache). */
export function loadMediabunny(): Promise<Mediabunny> {
  mb ??= import('mediabunny').catch((e: unknown) => {
    mb = null;
    throw e;
  });
  return mb;
}

/** Whether this browser can record here: a microphone, and an AAC encoder at one of our bitrates. */
export async function recordSupport(): Promise<Support> {
  if (
    typeof navigator === 'undefined' ||
    typeof (navigator.mediaDevices as MediaDevices | undefined)?.getUserMedia !== 'function'
  ) {
    return { ok: false, why: 'no-mic' };
  }
  if (typeof AudioEncoder === 'undefined') return { ok: false, why: 'no-aac' };
  const { canEncodeAudio, Quality } = await loadMediabunny();
  for (const bitrate of RECORD_BITRATES) {
    const ok = await canEncodeAudio('aac', {
      numberOfChannels: 1,
      sampleRate: RECORD_SAMPLE_RATE,
      quality: new Quality({ bitrate }),
    }).catch(() => false);
    if (ok) return { ok: true, bitrate };
  }
  return { ok: false, why: 'no-aac' };
}

/** The microphone, as plain as the browser gives it: no echo cancelling or level riding, mono. */
export function openMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    video: false,
  });
}

/** Why the microphone couldn't be opened, in the words the panel uses. */
export function micProblem(e: unknown): 'denied' | 'missing' | 'busy' | 'failed' {
  const name = e instanceof DOMException || e instanceof Error ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy';
  return 'failed';
}

/** A level meter on the microphone: the sound's RMS now, read as often as it is drawn. */
export interface Meter {
  level(): number;
  close(): void;
}

export function meterFor(stream: MediaStream): Meter | null {
  const Ctx = window.AudioContext as typeof AudioContext | undefined;
  if (!Ctx) return null;
  const ctx = new Ctx();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  const source = ctx.createMediaStreamSource(stream);
  source.connect(analyser);
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  const buffer = new Float32Array(analyser.fftSize);
  return {
    level: () => {
      analyser.getFloatTimeDomainData(buffer);
      return rms(buffer);
    },
    close: () => {
      source.disconnect();
      void ctx.close().catch(() => undefined);
    },
  };
}

export type Take = {
  /** The M4A as recorded. */
  blob: Blob;
  seconds: number;
  /** The sound's level per `LEVEL_WINDOW_S`, from the samples as they were encoded. */
  levels: number[];
};

export interface Recorder {
  pause(): void;
  resume(): void;
  /** Ends the recording: the file, or a problem. */
  stop(): Promise<Take | { problem: 'failed' | 'empty' }>;
  /** Drops the recording: nothing is kept. */
  cancel(): void;
  /** Seconds recorded so far (pauses left out). */
  seconds(): number;
}

/**
 * Starts recording the microphone's track: AAC at `bitrate`, mono at 48 kHz, in an M4A held in
 * memory. `onFailed` hears of an encoder that stops part-way.
 */
export async function startRecorder(
  track: MediaStreamTrack,
  bitrate: number,
  onFailed: () => void,
): Promise<Recorder> {
  const m = await loadMediabunny();
  const levels: number[] = [];
  // The windows are measured on the samples as they are encoded, so they match the file's timeline.
  let window: Float32Array | null = null;
  let filled = 0;
  let frames = 0;
  const measure = (sample: InstanceType<Mediabunny['AudioSample']>) => {
    const n = sample.numberOfFrames;
    const data = new Float32Array(n);
    sample.copyTo(data, { planeIndex: 0, format: 'f32-planar' });
    const size = Math.round(sample.sampleRate * LEVEL_WINDOW_S);
    window ??= new Float32Array(size);
    for (let i = 0; i < n; i++) {
      window[filled++] = data[i] ?? 0;
      if (filled === window.length) {
        levels.push(rms(window));
        filled = 0;
      }
    }
    frames += n;
    return sample;
  };
  const target = new m.BufferTarget();
  const output = new m.Output({ format: new m.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const source = new m.MediaStreamAudioTrackSource(
    track as MediaStreamAudioTrack,
    {
      codec: 'aac',
      quality: new m.Quality({ bitrate }),
      transform: { numberOfChannels: 1, sampleRate: RECORD_SAMPLE_RATE, process: measure },
    },
    { timestampBase: 'zero' },
  );
  let failed = false;
  source.errorPromise.catch(() => {
    failed = true;
    onFailed();
  });
  output.addAudioTrack(source);
  await output.start();

  // The clock the panel shows: time recorded, not counting pauses.
  let banked = 0;
  let since: number | null = performance.now();
  const seconds = () => (banked + (since === null ? 0 : performance.now() - since)) / 1000;

  return {
    pause: () => {
      if (since === null) return;
      banked += performance.now() - since;
      since = null;
      source.pause();
    },
    resume: () => {
      if (since !== null) return;
      since = performance.now();
      source.resume();
    },
    seconds,
    cancel: () => {
      since = null;
      void output.cancel().catch(() => undefined);
    },
    stop: async () => {
      if (since !== null) banked += performance.now() - since;
      since = null;
      try {
        await output.finalize();
      } catch {
        return { problem: 'failed' };
      }
      if (failed || !target.buffer) return { problem: 'failed' };
      if (frames === 0) return { problem: 'empty' };
      if (filled > 0 && window) levels.push(rms(window.subarray(0, filled)));
      return {
        blob: new Blob([target.buffer], { type: 'audio/mp4' }),
        seconds: frames / RECORD_SAMPLE_RATE,
        levels,
      };
    },
  };
}

/**
 * The recording without the quiet at its start and end: the AAC packets between the bounds copied
 * as they are (no second encoding), to the nearest packet (about 21 ms).
 */
export async function trimTake(take: Take, bounds: Extract<Bounds, { kind: 'sound' }>): Promise<Take | null> {
  if (!bounds.trims) return take;
  const m = await loadMediabunny();
  const input = new m.Input({ source: new m.BlobSource(take.blob), formats: m.ALL_FORMATS });
  try {
    const target = new m.BufferTarget();
    const output = new m.Output({ format: new m.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const conversion = await m.Conversion.init({
      input,
      output,
      trim: { start: bounds.start, end: bounds.end },
      // Copied, never encoded again: a track that can't be copied is dropped, and with nothing
      // left the conversion is invalid, so the whole take stays.
      copy: { mode: 'forced' },
      tags: {},
      showWarnings: false,
    });
    if (!conversion.isValid) return null;
    await conversion.execute();
    if (!target.buffer) return null;
    const blob = new Blob([target.buffer], { type: 'audio/mp4' });
    const first = Math.floor(bounds.start / LEVEL_WINDOW_S);
    const last = Math.ceil(bounds.end / LEVEL_WINDOW_S);
    return { blob, seconds: bounds.end - bounds.start, levels: take.levels.slice(first, last) };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

/** Where the sound is in a take. */
export function boundsOf(take: Take): Bounds {
  return soundBounds(take.levels, take.seconds);
}

/** Whether a finished take can go up: the bucket's 50 MiB, and the room left across every bucket. */
export function takeFits(bytes: number, roomLeft: number | null): 'size' | 'room' | null {
  if (bytes > RECORDING_MAX_BYTES) return 'size';
  if (roomLeft !== null && bytes > roomLeft) return 'room';
  return null;
}
