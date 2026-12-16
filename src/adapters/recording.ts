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

/**
 * Asks for the microphone (the browser's prompt shows the first time) and starts recording. Stops
 * by itself at the two-minute cap, calling `onCap` so the screen can send what it has.
 */
export async function startRecording(onCap: () => void): Promise<Recorder> {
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
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      ...(type ? { mimeType: type } : {}),
      audioBitsPerSecond: VOICE_BITS_PER_SECOND,
    });
  } catch {
    release();
    throw new RecordingError('failed');
  }
  const chunks: Blob[] = [];
  recorder.addEventListener('dataavailable', (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  });
  const stopped = new Promise<void>((resolve) => {
    recorder.addEventListener('stop', () => {
      release();
      resolve();
    });
  });
  const startedAt = performance.now();
  let endedAt: number | null = null;
  const end = () => {
    if (recorder.state !== 'inactive') {
      endedAt = performance.now();
      recorder.stop();
    }
  };
  const cap = setTimeout(() => {
    end();
    onCap();
  }, MAX_VOICE_SECONDS * 1000);
  try {
    recorder.start(1000);
  } catch {
    clearTimeout(cap);
    release();
    throw new RecordingError('failed');
  }
  return {
    startedAt,
    async stop() {
      clearTimeout(cap);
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
      clearTimeout(cap);
      end();
      chunks.length = 0;
    },
  };
}
