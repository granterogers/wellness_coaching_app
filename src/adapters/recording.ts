import {
  MAX_VIDEO_SECONDS,
  pickVideoType,
  VIDEO_AUDIO_BITS_PER_SECOND,
  VIDEO_BITS_PER_SECOND,
  VIDEO_FRAME_RATE,
  VIDEO_HEIGHT,
  VIDEO_STOP_BYTES,
  VIDEO_WIDTH,
} from '@/shared/videoNote';
import {
  MAX_VOICE_SECONDS,
  pickRecordingType,
  VOICE_BITS_PER_SECOND,
  VOICE_STOP_BYTES,
  VOICE_STOP_WAIT_MS,
} from '@/shared/voice';
// The support checks live apart, so Today can ask them without loading the recorders.
import { canRecord, canRecordVideo } from './recordingSupport';

export { canRecord, canRecordVideo };

/**
 * Recording adapter (brief §2, §8). Web: getUserMedia + MediaRecorder; Capacitor can swap in a
 * native recorder behind the same shape later.
 */
export interface Recorded {
  blob: Blob;
  /** The type the recorder actually produced. */
  mimeType: string;
  elapsedMs: number;
}

export interface Recorder {
  /** Stops and hands back what was recorded. */
  stop(): Promise<Recorded>;
  /** Stops and throws the recording away. */
  cancel(): void;
  /** When recording began (performance.now()). */
  startedAt: number;
}

export type RecordingProblem = 'unsupported' | 'denied' | 'failed';

export class RecordingError extends Error {
  constructor(readonly problem: RecordingProblem) {
    super(problem);
  }
}

/** Why a recording ended without Send or Cancel ('cap': two minutes, or as big as a note may be). */
export type RecordingEnd = 'cap' | 'interrupted';

/**
 * Asks for the microphone (the browser's prompt shows the first time) and starts recording. Stops
 * by itself at the two-minute cap, or when something else takes the microphone (a phone call,
 * Siri, the screen locking, headphones going), calling `onEnded` so the screen can say so.
 */
export async function startRecording(onEnded: (why: RecordingEnd) => void): Promise<Recorder> {
  if (!canRecord()) throw new RecordingError('unsupported');
  const type = pickRecordingType((t) => MediaRecorder.isTypeSupported(t));
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    throw new RecordingError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'failed');
  }
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  try {
    return begin(stream, release, onEnded, {
      type,
      bits: { audioBitsPerSecond: VOICE_BITS_PER_SECOND },
      capMs: MAX_VOICE_SECONDS * 1000,
      stopBytes: VOICE_STOP_BYTES,
    });
  } catch {
    // Whatever went wrong after the microphone opened, it isn't left on.
    release();
    throw new RecordingError('failed');
  }
}

/** What differs between a voice note and a video note once the stream is open. */
interface Limits {
  type: string | null;
  bits: Pick<MediaRecorderOptions, 'audioBitsPerSecond' | 'videoBitsPerSecond'>;
  capMs: number;
  stopBytes: number;
}

function begin(
  stream: MediaStream,
  release: () => void,
  onEnded: (why: RecordingEnd) => void,
  { type, bits, capMs, stopBytes }: Limits,
): Recorder {
  const recorder = new MediaRecorder(stream, {
    ...(type ? { mimeType: type } : {}),
    ...bits,
  });
  const chunks: Blob[] = [];
  let bytes = 0;
  let full = false;
  recorder.addEventListener('dataavailable', (e) => {
    if (e.data.size === 0) return;
    chunks.push(e.data);
    bytes += e.data.size;
    // A browser that records well above the asked bitrate stops here rather than past the limit.
    if (bytes >= stopBytes && !asked && !full) {
      full = true;
      end();
      onEnded('cap');
    }
  });
  const startedAt = performance.now();
  let endedAt: number | null = null;
  /** Set once the screen has asked to stop (Send, Cancel) or the cap was reached. */
  let asked = false;
  const cap = setTimeout(() => {
    end();
    onEnded('cap');
  }, capMs);
  const stopped = new Promise<void>((resolve) => {
    recorder.addEventListener('stop', () => {
      endedAt ??= performance.now();
      clearTimeout(cap);
      release();
      resolve();
      if (!asked) onEnded('interrupted');
    });
  });
  const end = () => {
    asked = true;
    clearTimeout(cap);
    if (recorder.state !== 'inactive') {
      endedAt = performance.now();
      recorder.stop();
    }
  };
  // Something else stopped it: the recorder failed, or the microphone went away or was muted (iOS
  // mutes rather than ends the track for a call or Siri).
  const lost = () => {
    if (recorder.state !== 'inactive') {
      endedAt = performance.now();
      recorder.stop();
    }
  };
  recorder.addEventListener('error', lost);
  for (const track of stream.getTracks()) {
    track.addEventListener('ended', lost);
    track.addEventListener('mute', lost);
  }
  try {
    recorder.start(1000);
  } catch (error) {
    clearTimeout(cap);
    throw error;
  }
  return {
    startedAt,
    async stop() {
      end();
      // A recorder that never says it stopped keeps what it handed over, and the microphone goes.
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        stopped,
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            release();
            resolve();
          }, VOICE_STOP_WAIT_MS);
        }),
      ]);
      clearTimeout(timer);
      const mimeType = recorder.mimeType || type || chunks[0]?.type || '';
      return {
        blob: new Blob(chunks, { type: mimeType }),
        mimeType,
        elapsedMs: (endedAt ?? performance.now()) - startedAt,
      };
    },
    cancel() {
      end();
      chunks.length = 0;
    },
  };
}

/** Which camera: the one facing the client (to show their face or posture) or the one behind. */
export type Facing = 'user' | 'environment';

/** An open camera and microphone, shown as a preview before (and while) recording. */
export interface Camera {
  stream: MediaStream;
  facing: Facing;
  /** Turns the camera and microphone off. Safe to call twice. */
  close(): void;
}

/**
 * Asks for the camera and microphone (the browser's prompt shows the first time) at a size small
 * enough to send. Throws a RecordingError: 'denied' when refused, 'unsupported' without recording.
 */
export async function openCamera(facing: Facing): Promise<Camera> {
  if (!canRecordVideo()) throw new RecordingError('unsupported');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: facing,
        width: { ideal: VIDEO_WIDTH },
        height: { ideal: VIDEO_HEIGHT },
        frameRate: { ideal: VIDEO_FRAME_RATE, max: 30 },
      },
      audio: true,
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    throw new RecordingError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'failed');
  }
  let open = true;
  return {
    stream,
    facing,
    close() {
      if (!open) return;
      open = false;
      for (const track of stream.getTracks()) track.stop();
    },
  };
}

/**
 * Records a video note from an open camera. Stops by itself at 30 seconds or near the bucket's
 * limit ('cap'), or when the camera or microphone goes ('interrupted'); either way the camera is
 * turned off once recording ends.
 */
export function recordVideo(camera: Camera, onEnded: (why: RecordingEnd) => void): Recorder {
  const type = pickVideoType((t) => MediaRecorder.isTypeSupported(t));
  try {
    const release = () => {
      camera.close();
    };
    return begin(camera.stream, release, onEnded, {
      type,
      bits: { videoBitsPerSecond: VIDEO_BITS_PER_SECOND, audioBitsPerSecond: VIDEO_AUDIO_BITS_PER_SECOND },
      capMs: MAX_VIDEO_SECONDS * 1000,
      stopBytes: VIDEO_STOP_BYTES,
    });
  } catch {
    camera.close();
    throw new RecordingError('failed');
  }
}
