import { pickVideoType } from '@/shared/videoNote';
import { pickRecordingType } from '@/shared/voice';

/*
 * Whether this browser can record at all: asked by Today on every visit, so kept apart from the
 * recorders (recording.ts), which load only with the feeling sheet.
 */

const canCapture = (): boolean =>
  typeof navigator !== 'undefined' &&
  // Missing outside secure contexts, whatever the types say.
  'mediaDevices' in navigator &&
  typeof navigator.mediaDevices.getUserMedia === 'function' &&
  typeof MediaRecorder !== 'undefined';

/** Whether this browser can record a voice note at all. */
export function canRecord(): boolean {
  return canCapture() && pickRecordingType((t) => MediaRecorder.isTypeSupported(t)) !== null;
}

/** Whether this browser can record a video note at all. */
export function canRecordVideo(): boolean {
  return canCapture() && pickVideoType((t) => MediaRecorder.isTypeSupported(t)) !== null;
}
