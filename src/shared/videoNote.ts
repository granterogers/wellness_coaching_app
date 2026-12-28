/**
 * Video-note rules (DECISIONS 2026-12-28): a short video for the coach, a `voice_notes` row with a
 * video type whose file goes in the private `video-notes` bucket. Pure, so the recorder, the outbox
 * and the export share one source of truth with the database's checks.
 */
import {
  MAX_VOICE_BYTES,
  MAX_VOICE_SECONDS,
  MIN_VOICE_MS,
  containerOf,
  storedType,
  voiceNotePath,
} from './voice';

/** The longest video note, and the database's cap for a video (`duration_sec ≤ 30`). */
export const MAX_VIDEO_SECONDS = 30;
/** The video-notes bucket's limit per file (3 MiB). */
export const MAX_VIDEO_BYTES = 3 * 1024 * 1024;
/**
 * The recorder stops itself once it has this much, leaving room for its last chunk (a second of
 * video, even well above the bitrate asked for), so a video never ends up too big to send.
 */
export const VIDEO_STOP_BYTES = MAX_VIDEO_BYTES - 640 * 1024;
/** About 600 kbps of picture at 480p and 48 kbps of sound: 30 seconds is about 2.4 MB. */
export const VIDEO_BITS_PER_SECOND = 500_000;
export const VIDEO_AUDIO_BITS_PER_SECOND = 48_000;
/** What the camera is asked for: enough to see a knee or a posture, small enough to send. */
export const VIDEO_WIDTH = 640;
export const VIDEO_HEIGHT = 480;
export const VIDEO_FRAME_RATE = 24;

/**
 * Recording types in order of preference: H.264 in MP4 first, which every iPhone and Mac plays (and
 * Safari and recent Chrome record), then VP9 or VP8 in WebM (Chrome and Firefox elsewhere).
 */
export const VIDEO_RECORDING_TYPES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const;

/** The first video type this browser can record, or null when it can record none of them. */
export function pickVideoType(isTypeSupported: (type: string) => boolean): string | null {
  for (const type of VIDEO_RECORDING_TYPES) {
    try {
      if (isTypeSupported(type)) return type;
    } catch {
      // A browser that throws for a type can't record it.
    }
  }
  return null;
}

export type NoteKind = 'audio' | 'video';
export type NoteContainer = 'mp4' | 'webm';
export type NoteBucket = 'voice-notes' | 'video-notes';

/** Whether a type is a voice note's or a video note's, by its top-level type. */
export function noteKindOf(mimeType: string): NoteKind | null {
  const top = mimeType.split('/')[0]?.trim().toLowerCase();
  return top === 'audio' || top === 'video' ? top : null;
}

/** The container of a video type, or null for one the video-notes bucket doesn't take. */
export function videoContainerOf(mimeType: string): NoteContainer | null {
  const base = mimeType.split(';')[0]?.trim().toLowerCase();
  if (base === 'video/mp4') return 'mp4';
  if (base === 'video/webm') return 'webm';
  return null;
}

const STORED_VIDEO_TYPE = /^video\/(mp4|webm)(;\s*codecs=[A-Za-z0-9.,"\s-]{1,40})?$/;

/** The type to store for a recorded video: its codecs where the database allows them, else bare. */
export function storedVideoType(recorded: string): string | null {
  const container = videoContainerOf(recorded);
  if (!container) return null;
  const trimmed = recorded.trim();
  return STORED_VIDEO_TYPE.test(trimmed) ? trimmed : `video/${container}`;
}

/** `{client_id}/{uuid}.{mp4|webm}` in the video-notes bucket. */
export function videoNotePath(clientId: string, fileId: string, container: NoteContainer): string {
  return `${clientId}/${fileId}.${container}`;
}

/** Whole seconds for the database (1–30), or null when it was too short to keep. */
export function videoSeconds(elapsedMs: number): number | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < MIN_VOICE_MS) return null;
  return Math.min(MAX_VIDEO_SECONDS, Math.max(1, Math.round(elapsedMs / 1000)));
}

/** Where and how a note's file goes up, for either kind. */
export interface NoteFile {
  kind: NoteKind;
  bucket: NoteBucket;
  /** The type to store on the row (with codecs where allowed). */
  mimeType: string;
  /** The bare container type Storage is sent (its bucket checks it against its list). */
  contentType: string;
  maxBytes: number;
  maxSeconds: number;
  path: (clientId: string, fileId: string) => string;
}

/** A recorded type's file rules, or null for a type neither bucket takes. */
export function noteFileOf(recorded: string): NoteFile | null {
  const kind = noteKindOf(recorded);
  if (kind === 'audio') {
    const mimeType = storedType(recorded);
    const container = containerOf(recorded);
    if (!mimeType || !container) return null;
    return {
      kind,
      bucket: 'voice-notes',
      mimeType,
      contentType: `audio/${container}`,
      maxBytes: MAX_VOICE_BYTES,
      maxSeconds: MAX_VOICE_SECONDS,
      path: (clientId, fileId) => voiceNotePath(clientId, fileId, container),
    };
  }
  if (kind === 'video') {
    const mimeType = storedVideoType(recorded);
    const container = videoContainerOf(recorded);
    if (!mimeType || !container) return null;
    return {
      kind,
      bucket: 'video-notes',
      mimeType,
      contentType: `video/${container}`,
      maxBytes: MAX_VIDEO_BYTES,
      maxSeconds: MAX_VIDEO_SECONDS,
      path: (clientId, fileId) => videoNotePath(clientId, fileId, container),
    };
  }
  return null;
}

/** "0:07 / 0:30" style clock for the video recorder (seconds only ever reach 30). */
export function videoClockOf(elapsedMs: number): string {
  const total = Math.min(MAX_VIDEO_SECONDS, Math.max(0, Math.floor(elapsedMs / 1000)));
  return `0:${String(total).padStart(2, '0')}`;
}

/** Seconds left before the cap, for the recorder to show (never below zero). */
export function videoSecondsLeft(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs)) return MAX_VIDEO_SECONDS;
  return Math.max(0, MAX_VIDEO_SECONDS - Math.floor(Math.max(0, elapsedMs) / 1000));
}

/** A video note leaves the coach's sight, and the device's list of what was sent, after 30 days. */
export const VIDEO_KEPT_DAYS = 30;

/** The server's caps on video notes (free-tier storage): 3 in a day, 10 in 30 days. */
export const VIDEOS_PER_DAY = 3;
export const VIDEOS_PER_30_DAYS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether one more video fits under the caps, given when the client's videos were sent or recorded
 * (milliseconds; those still on the device count too). Checked before the camera opens, so a video
 * the server would refuse is never recorded.
 */
export function videoRoom(times: readonly number[], now: number): boolean {
  const day = times.filter((t) => t > now - DAY_MS).length;
  const month = times.filter((t) => t > now - VIDEO_KEPT_DAYS * DAY_MS).length;
  return day < VIDEOS_PER_DAY && month < VIDEOS_PER_30_DAYS;
}
