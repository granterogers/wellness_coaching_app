/**
 * Practice demo videos (DECISIONS 2026-12-29): the limits and the arithmetic of the coach's
 * in-browser encoding. The coach chooses a clip; their browser makes an H.264 + AAC MP4 of it at
 * most 720 px on the short side, about 1 Mbps, so a minute is about 8 MB, before anything is
 * uploaded. The database holds the same limits (the bucket's 30 MiB, the 500 MiB room per coach, and no new video once all files pass 850 MiB).
 */

/** The longest clip taken. */
export const DEMO_MAX_SECONDS = 180;
/** The practice-video bucket's limit, after encoding. */
export const DEMO_MAX_BYTES = 31_457_280;
/** The most demo video a coach keeps (the database's own figure is what counts). */
export const DEMO_ROOM_BYTES = 524_288_000;
/** The short side of the encoded picture, at most. */
export const DEMO_SHORT_SIDE = 720;
/** The video bitrate at 720p: clear for a body moving, small for a phone's data. */
export const DEMO_VIDEO_BITRATE = 1_000_000;
/** The least video bitrate, however small the picture. */
export const DEMO_VIDEO_BITRATE_MIN = 300_000;
/** AAC: a voice and music stay clear. */
export const DEMO_AUDIO_BITRATE = 96_000;
/** Frames a second, at most: a phone's 60 fps clip is halved. */
export const DEMO_MAX_FRAME_RATE = 30;
/** Seconds between key frames, so a seek lands quickly. */
export const DEMO_KEY_FRAME_SECONDS = 2;

/** `{coach uuid}/{uuid}.mp4`, as the table's check allows. */
const VIDEO =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/;

/** A practice row's demo video, or null for anything that isn't one of the app's own names. */
export function toVideoPath(value: unknown): string | null {
  return typeof value === 'string' && VIDEO.test(value) ? value : null;
}

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));

/**
 * The encoded picture's size: the clip's own (as displayed, so a portrait phone clip stays
 * portrait), scaled down so the short side is at most 720, both sides even (H.264 needs it). A
 * smaller clip is never scaled up.
 */
export function demoSize(width: number, height: number): { width: number; height: number } {
  if (!(width > 0 && height > 0)) return { width: 0, height: 0 };
  const short = Math.min(width, height);
  const scale = short > DEMO_SHORT_SIDE ? DEMO_SHORT_SIDE / short : 1;
  return { width: even(width * scale), height: even(height * scale) };
}

/** The video bitrate for this picture: 1 Mbps at 720p, less for fewer pixels, never under 300 kbps. */
export function demoVideoBitrate(width: number, height: number): number {
  const share = (width * height) / (1280 * 720);
  return Math.round(
    Math.min(DEMO_VIDEO_BITRATE, Math.max(DEMO_VIDEO_BITRATE_MIN, DEMO_VIDEO_BITRATE * share)),
  );
}

/** The frame rate to encode at: the clip's own up to 30, or 30 for a faster clip; null to keep it. */
export function demoFrameRate(source: number | null): number | null {
  if (source === null || !Number.isFinite(source) || source <= 0) return null;
  return source > DEMO_MAX_FRAME_RATE + 1 ? DEMO_MAX_FRAME_RATE : null;
}

/** About how big the encoded file will be, in bytes (bitrates plus 2% for the container). */
export function demoEstimate(seconds: number, width: number, height: number): number {
  const { width: w, height: h } = demoSize(width, height);
  return Math.ceil((((demoVideoBitrate(w, h) + DEMO_AUDIO_BITRATE) * seconds) / 8) * 1.02);
}

export type DemoRefusal = 'tooLong' | 'tooBig' | 'noRoom';

/**
 * Whether a clip can be taken before it is encoded: at most 3 minutes, and room for about its
 * size in what the coach has left (`room`: bytes free, or null while unknown). Encoding a clip that
 * could never be kept would only waste the coach's time.
 */
export function demoCheck(
  seconds: number,
  width: number,
  height: number,
  room: number | null,
): DemoRefusal | null {
  if (!(seconds > 0) || seconds > DEMO_MAX_SECONDS + 0.5) return 'tooLong';
  const estimate = demoEstimate(seconds, width, height);
  if (estimate > DEMO_MAX_BYTES) return 'tooBig';
  if (room !== null && estimate > room) return 'noRoom';
  return null;
}

/** Whether an encoded file can go up: within the bucket's limit and the room left. */
export function demoFits(bytes: number, room: number | null): DemoRefusal | null {
  if (bytes > DEMO_MAX_BYTES) return 'tooBig';
  if (room !== null && bytes > room) return 'noRoom';
  return null;
}

/** Room left, never below none. */
export function demoRoom(used: number, cap: number): number {
  return Math.max(0, cap - used);
}
