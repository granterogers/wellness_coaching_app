import { MAX_VOICE_SECONDS, pickRecordingType, VOICE_BITS_PER_SECOND } from '@/shared/voice';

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

/** Whether this browser can record a voice note at all. */
export function canRecord(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    // Missing outside secure contexts, whatever the types say.
    'mediaDevices' in navigator &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined' &&
    pickRecordingType((t) => MediaRecorder.isTypeSupported(t)) !== null
  );
}

/** Why a recording ended without Send or Cancel. */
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
    return begin(stream, type, release, onEnded);
  } catch {
    // Whatever went wrong after the microphone opened, it isn't left on.
    release();
    throw new RecordingError('failed');
  }
}

function begin(
  stream: MediaStream,
  type: string | null,
  release: () => void,
  onEnded: (why: RecordingEnd) => void,
): Recorder {
  const recorder = new MediaRecorder(stream, {
    ...(type ? { mimeType: type } : {}),
    audioBitsPerSecond: VOICE_BITS_PER_SECOND,
  });
  const chunks: Blob[] = [];
  recorder.addEventListener('dataavailable', (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  });
  const startedAt = performance.now();
  let endedAt: number | null = null;
  /** Set once the screen has asked to stop (Send, Cancel) or the cap was reached. */
  let asked = false;
  const cap = setTimeout(() => {
    end();
    onEnded('cap');
  }, MAX_VOICE_SECONDS * 1000);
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
  // Something else stopped it: the recorder failed, or the microphone went away.
  const lost = () => {
    if (recorder.state !== 'inactive') {
      endedAt = performance.now();
      recorder.stop();
    }
  };
  recorder.addEventListener('error', lost);
  for (const track of stream.getTracks()) track.addEventListener('ended', lost);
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
      await stopped;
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
