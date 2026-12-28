import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_VOICE_SECONDS, VOICE_STOP_BYTES, VOICE_STOP_WAIT_MS } from '@/shared/voice';
import { MAX_VIDEO_SECONDS, VIDEO_BITS_PER_SECOND, VIDEO_STOP_BYTES } from '@/shared/videoNote';
import { canRecordVideo, openCamera, recordVideo, RecordingError, startRecording } from './recording';

/** A stand-in microphone track and MediaRecorder, driven by the test. */
class Track extends EventTarget {
  stopped = false;
  stop() {
    this.stopped = true;
  }
}

class Recorder extends EventTarget {
  static last: Recorder | null = null;
  static isTypeSupported = (type: string) => type.startsWith('audio/mp4');
  state: 'inactive' | 'recording' = 'inactive';
  /** Set to make stop() never say it stopped. */
  silentStop = false;
  mimeType: string;
  constructor(_stream: unknown, options: { mimeType?: string }) {
    super();
    this.mimeType = options.mimeType ?? '';
    Recorder.last = this;
  }
  start() {
    this.state = 'recording';
  }
  /** Hands over a chunk, as the browser does every timeslice. */
  give(bytes: number) {
    const e = new Event('dataavailable') as Event & { data: Blob };
    e.data = new Blob([new Uint8Array(bytes)], { type: this.mimeType });
    this.dispatchEvent(e);
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.give(10);
    if (!this.silentStop) this.dispatchEvent(new Event('stop'));
  }
}

let track: Track;
let micOpen = false;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  track = new Track();
  micOpen = false;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: () => {
        micOpen = true;
        return Promise.resolve({ getTracks: () => [track] });
      },
    },
  });
  vi.stubGlobal('MediaRecorder', Recorder);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const recorder = () => {
  if (!Recorder.last) throw new Error('no recorder');
  return Recorder.last;
};

describe('startRecording', () => {
  it('records until asked, hands back what it got and frees the microphone', async () => {
    const ended = vi.fn();
    const r = await startRecording(ended);
    expect(micOpen).toBe(true);
    recorder().give(100);
    await vi.advanceTimersByTimeAsync(4000);
    const recorded = await r.stop();
    expect(recorded.blob.size).toBe(110);
    expect(recorded.mimeType).toMatch(/^audio\/mp4/);
    expect(recorded.elapsedMs).toBeGreaterThanOrEqual(4000);
    expect(track.stopped).toBe(true);
    expect(ended).not.toHaveBeenCalled();
  });

  it('stops by itself at two minutes', async () => {
    const ended = vi.fn();
    await startRecording(ended);
    await vi.advanceTimersByTimeAsync(MAX_VOICE_SECONDS * 1000);
    expect(ended).toHaveBeenCalledExactlyOnceWith('cap');
    expect(recorder().state).toBe('inactive');
  });

  it('stops by itself once the note is nearly as big as one may be', async () => {
    const ended = vi.fn();
    const r = await startRecording(ended);
    recorder().give(VOICE_STOP_BYTES - 1);
    expect(ended).not.toHaveBeenCalled();
    recorder().give(1);
    expect(ended).toHaveBeenCalledExactlyOnceWith('cap');
    expect((await r.stop()).blob.size).toBe(VOICE_STOP_BYTES + 10);
    expect(ended).toHaveBeenCalledOnce();
  });

  for (const event of ['ended', 'mute']) {
    it(`a microphone ${event === 'ended' ? 'taken away' : 'muted (a call on iOS)'} stops it, keeping what there is`, async () => {
      const ended = vi.fn();
      const r = await startRecording(ended);
      recorder().give(50);
      await vi.advanceTimersByTimeAsync(3000);
      track.dispatchEvent(new Event(event));
      expect(ended).toHaveBeenCalledExactlyOnceWith('interrupted');
      expect(track.stopped).toBe(true);
      await vi.advanceTimersByTimeAsync(5000);
      const recorded = await r.stop();
      expect(recorded.blob.size).toBe(60);
      expect(recorded.elapsedMs).toBeLessThan(4000);
    });
  }

  it('a recorder that never says it stopped still hands back what it got, and frees the microphone', async () => {
    const r = await startRecording(vi.fn());
    recorder().silentStop = true;
    recorder().give(20);
    const stopping = r.stop();
    await vi.advanceTimersByTimeAsync(VOICE_STOP_WAIT_MS);
    expect((await stopping).blob.size).toBe(30);
    expect(track.stopped).toBe(true);
  });

  it('cancel throws the recording away', async () => {
    const ended = vi.fn();
    const r = await startRecording(ended);
    recorder().give(20);
    r.cancel();
    expect(track.stopped).toBe(true);
    expect(ended).not.toHaveBeenCalled();
  });

  it('a recorder that fails to start leaves the microphone off', async () => {
    vi.stubGlobal(
      'MediaRecorder',
      class extends Recorder {
        override start() {
          throw new Error('no');
        }
      },
    );
    await expect(startRecording(vi.fn())).rejects.toEqual(new RecordingError('failed'));
    expect(track.stopped).toBe(true);
  });

  it('a refused microphone is "denied"; a browser without recording is "unsupported"', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => Promise.reject(new DOMException('no', 'NotAllowedError')) },
    });
    await expect(startRecording(vi.fn())).rejects.toEqual(new RecordingError('denied'));
    vi.stubGlobal('MediaRecorder', undefined);
    await expect(startRecording(vi.fn())).rejects.toEqual(new RecordingError('unsupported'));
  });
});

/** A MediaRecorder that records video too, and keeps the options it was given. */
class VideoRecorder extends Recorder {
  static override isTypeSupported = (type: string) =>
    type.startsWith('video/webm') || type.startsWith('audio/');
  static options: MediaRecorderOptions | null = null;
  constructor(stream: unknown, options: MediaRecorderOptions) {
    super(stream, options);
    VideoRecorder.options = options;
  }
}

describe('video notes', () => {
  let asked: MediaStreamConstraints[];
  let audioTrack: Track;
  beforeEach(() => {
    asked = [];
    audioTrack = new Track();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: (c: MediaStreamConstraints) => {
          asked.push(c);
          return Promise.resolve({ getTracks: () => [track, audioTrack] });
        },
      },
    });
    vi.stubGlobal('MediaRecorder', VideoRecorder);
  });

  it('can record video only where a video type records', () => {
    expect(canRecordVideo()).toBe(true);
    vi.stubGlobal('MediaRecorder', Recorder); // audio only
    expect(canRecordVideo()).toBe(false);
  });

  it('opens the chosen camera and the microphone, small, and closes both once', async () => {
    const camera = await openCamera('environment');
    expect(camera.facing).toBe('environment');
    expect(asked[0]?.audio).toBe(true);
    expect(asked[0]?.video).toMatchObject({
      facingMode: 'environment',
      width: { ideal: 640 },
      height: { ideal: 480 },
    });
    camera.close();
    camera.close();
    expect([track.stopped, audioTrack.stopped]).toEqual([true, true]);
  });

  it('a refused camera is "denied", one that fails is "failed", no video recording is "unsupported"', async () => {
    const refuse = (name: string) =>
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.reject(new DOMException('no', name)) },
      });
    refuse('NotAllowedError');
    await expect(openCamera('user')).rejects.toEqual(new RecordingError('denied'));
    refuse('NotReadableError');
    await expect(openCamera('user')).rejects.toEqual(new RecordingError('failed'));
    vi.stubGlobal('MediaRecorder', Recorder);
    await expect(openCamera('user')).rejects.toEqual(new RecordingError('unsupported'));
  });

  it('records a video at the small bitrate and turns the camera off when it stops', async () => {
    const camera = await openCamera('user');
    const r = recordVideo(camera, vi.fn());
    expect(VideoRecorder.options).toMatchObject({
      mimeType: 'video/webm;codecs=vp9,opus',
      videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
    });
    recorder().give(500);
    const recorded = await r.stop();
    expect(recorded.mimeType).toBe('video/webm;codecs=vp9,opus');
    expect(recorded.blob.size).toBe(510);
    expect([track.stopped, audioTrack.stopped]).toEqual([true, true]);
  });

  it('stops by itself at 30 seconds', async () => {
    const ended = vi.fn();
    recordVideo(await openCamera('user'), ended);
    await vi.advanceTimersByTimeAsync(MAX_VIDEO_SECONDS * 1000 - 1);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toHaveBeenCalledExactlyOnceWith('cap');
    expect(track.stopped).toBe(true);
  });

  it('stops by itself once the video is nearly as big as one may be', async () => {
    const ended = vi.fn();
    const r = recordVideo(await openCamera('user'), ended);
    recorder().give(VIDEO_STOP_BYTES - 1);
    expect(ended).not.toHaveBeenCalled();
    recorder().give(1);
    expect(ended).toHaveBeenCalledExactlyOnceWith('cap');
    expect((await r.stop()).blob.size).toBe(VIDEO_STOP_BYTES + 10);
  });

  it('the camera going away stops it, keeping what there is', async () => {
    const ended = vi.fn();
    const r = recordVideo(await openCamera('user'), ended);
    recorder().give(50);
    track.dispatchEvent(new Event('ended'));
    expect(ended).toHaveBeenCalledExactlyOnceWith('interrupted');
    expect((await r.stop()).blob.size).toBe(60);
  });

  it('a recorder that fails to start turns the camera off', async () => {
    vi.stubGlobal(
      'MediaRecorder',
      class extends VideoRecorder {
        override start() {
          throw new Error('no');
        }
      },
    );
    const camera = await openCamera('user');
    expect(() => recordVideo(camera, vi.fn())).toThrow(new RecordingError('failed'));
    expect(audioTrack.stopped).toBe(true);
  });
});
