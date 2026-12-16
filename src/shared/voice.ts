/**
 * Voice-note rules (brief §8): which format to record in, what is stored, and how long a note may
 * be. Pure, so the recorder and the upload share one source of truth.
 */

/** The longest voice note, and the database's cap (`duration_sec ≤ 120`). */
export const MAX_VOICE_SECONDS = 120;
/** Shorter than this is a slip of the finger, not a note (`duration_sec ≥ 1`). */
export const MIN_VOICE_MS = 1000;
/** The voice-notes bucket's limit per file (2 MiB). */
export const MAX_VOICE_BYTES = 2 * 1024 * 1024;
/**
 * The recorder stops itself once it has this much, leaving room for its last chunk (up to a second
 * of audio, even at a bitrate far above the one asked for), so a note never ends up too big.
 */
export const VOICE_STOP_BYTES = MAX_VOICE_BYTES - 256 * 1024;
/** How long to wait for the recorder's own stop before keeping what it has handed over. */
export const VOICE_STOP_WAIT_MS = 3000;
/** Within the brief's 32–64 kbps: 2 minutes stays under 1 MB (the bucket allows 2 MB). */
export const VOICE_BITS_PER_SECOND = 48_000;

/**
 * Recording types in order of preference: AAC in MP4 first, because iPhones before iOS 18.4 can't
 * play Opus in WebM, then Opus in WebM (Chrome and Firefox on Android and desktop).
 */
export const RECORDING_TYPES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
] as const;

/** The first type this browser can record, or null when it can record none of them. */
export function pickRecordingType(isTypeSupported: (type: string) => boolean): string | null {
  for (const type of RECORDING_TYPES) {
    try {
      if (isTypeSupported(type)) return type;
    } catch {
      // A browser that throws for a type can't record it.
    }
  }
  return null;
}

export type VoiceContainer = 'mp4' | 'webm';

/** The container a recorded type is in, or null for one the bucket doesn't take. */
export function containerOf(mimeType: string): VoiceContainer | null {
  const base = mimeType.split(';')[0]?.trim().toLowerCase();
  if (base === 'audio/mp4') return 'mp4';
  if (base === 'audio/webm') return 'webm';
  return null;
}

const STORED_TYPE = /^audio\/(mp4|webm)(;\s*codecs=[A-Za-z0-9.,"\s-]{1,40})?$/;

/**
 * The type to store for what the recorder reports: the real type, with its codecs where the
 * database's check allows them, else the bare container. Null for a container the bucket refuses.
 */
export function storedType(recorded: string): string | null {
  const container = containerOf(recorded);
  if (!container) return null;
  const trimmed = recorded.trim();
  return STORED_TYPE.test(trimmed) ? trimmed : `audio/${container}`;
}

/** The file extension for a container, as the database's path check expects. */
export function extensionOf(container: VoiceContainer): 'm4a' | 'webm' {
  return container === 'mp4' ? 'm4a' : 'webm';
}

/** `{client_id}/{uuid}.{m4a|webm}` in the voice-notes bucket. */
export function voiceNotePath(clientId: string, fileId: string, container: VoiceContainer): string {
  return `${clientId}/${fileId}.${extensionOf(container)}`;
}

/** Whole seconds for the database (1–120), or null when it was too short to keep. */
export function voiceSeconds(elapsedMs: number): number | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < MIN_VOICE_MS) return null;
  return Math.min(MAX_VOICE_SECONDS, Math.max(1, Math.round(elapsedMs / 1000)));
}

/** "0:07", "1:42", "2:00" for the recorder's timer. */
export function clockOf(elapsedMs: number): string {
  const total = Math.min(MAX_VOICE_SECONDS, Math.max(0, Math.floor(elapsedMs / 1000)));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes)}:${String(seconds).padStart(2, '0')}`;
}

/**
 * A file may go up only within an hour of its row (the storage policy). A row older than this,
 * still without its file, is replaced by a fresh one first, leaving a margin for a slow upload.
 */
export const ROW_FRESH_MS = 45 * 60 * 1000;

export function rowIsFresh(createdAt: string, now: Date = new Date()): boolean {
  const made = Date.parse(createdAt);
  return Number.isFinite(made) && now.getTime() - made < ROW_FRESH_MS;
}
