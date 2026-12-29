import { practiceFiles, type PracticeFile } from './practiceFile';

/**
 * A practice's demo video, ready to watch (DECISIONS 2026-12-29): signed by `practice-audio-url`
 * (`kind: 'video'`), downloaded whole once it is asked for (never before) and kept on this device
 * (`practiceFile.ts`), so it plays offline from then on.
 */
export type DemoVideo = PracticeFile;

export const VIDEO_CACHE = 'practice-video-v1';
/** About five 3-minute videos at the app’s 8 MB a minute; the one played longest ago goes first. */
export const VIDEO_KEEP_BYTES = 120 * 1024 * 1024;

const videos = practiceFiles({
  cache: VIDEO_CACHE,
  bucket: 'practice-video',
  kind: 'video',
  type: 'video/',
  fallbackType: 'video/mp4',
  keepBytes: VIDEO_KEEP_BYTES,
});

/** What is kept at most; tests lower it. */
export const videoLimits = videos.limits;
/** Tests only: forget what is kept in memory. */
export const forgetVideosInMemory = videos.forgetInMemory;
/** Lets go of a kept video that won't play, so the next try downloads it afresh. */
export const forgetDemoVideo = videos.forget;
/** The demo video at `videoPath` of practice `practiceId`, from this device or downloaded now. */
export const loadDemoVideo = videos.load;
