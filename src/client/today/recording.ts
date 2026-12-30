import { practiceFiles, type PracticeFile } from './practiceFile';

export { DOWNLOAD_TIMEOUT_MS } from './practiceFile';

/**
 * A practice's recording, ready to play (DECISIONS 2026-12-26): signed by `practice-audio-url`,
 * downloaded whole and kept on this device (`practiceFile.ts`).
 */
export type Recording = PracticeFile;

export const CACHE = 'practice-audio-v1';
/** About ten 20-minute recordings at the 48 kbps mono the coach is asked to upload. */
export const KEEP_BYTES = 80 * 1024 * 1024;

const recordings = practiceFiles({
  cache: CACHE,
  bucket: 'practice-audio',
  type: 'audio/',
  fallbackType: 'audio/mpeg',
  keepBytes: KEEP_BYTES,
});

/** What is kept at most; tests lower it. */
export const limits = recordings.limits;
/** Tests only: forget what is kept in memory. */
export const forgetInMemory = recordings.forgetInMemory;
/** Lets go of a kept recording that won't play, so the next try downloads it afresh. */
export const forgetRecording = recordings.forget;
/** The recording at `audioPath` of practice `practiceId`, from this device or downloaded now. */
export const loadRecording = recordings.load;
