import { supabase } from '@/adapters/supabase';
import { VIDEO_KEPT_DAYS } from '@/shared/videoNote';

/**
 * How long a signed URL lives (the function's cap), and how much of it must be left to start
 * playing: the longest note (two minutes) and some slack, so a note never outlives its URL.
 */
const URL_LIFE_MS = 600_000;
const URL_MARGIN_MS = 180_000;
const TIMEOUT_MS = 15_000;

export type VoiceUrl =
  | { kind: 'url'; url: string; expiresAt: number }
  | { kind: 'not-yet' }
  /** Not the coach's to hear any more (consent withdrawn, or the coaching ended before it). */
  | { kind: 'gone' }
  | { kind: 'failed' };

interface FunctionsErrorLike {
  name?: unknown;
  context?: unknown;
}

/**
 * A short-lived URL for a voice note's audio (or a video note's file), from the `voice-note-url` Edge Function with the
 * coach's own session: Postgres checks they may hear it, and the URL lasts at most 10 minutes.
 * `not-yet` while the client's upload hasn't landed.
 */
export async function voiceNoteUrl(noteId: number, now = Date.now()): Promise<VoiceUrl> {
  try {
    const sb = await supabase();
    const reply = await sb.functions.invoke<{ path?: unknown; expires_in?: unknown }>('voice-note-url', {
      body: { note_id: noteId },
      timeout: TIMEOUT_MS,
    });
    const error: unknown = reply.error;
    if (error) {
      const e = error as FunctionsErrorLike;
      if (e.name === 'FunctionsHttpError' && e.context instanceof Response) {
        const status = e.context.status;
        const body = (await e.context.json().catch(() => null)) as { error?: unknown } | null;
        if (status === 404 && body?.error === 'not_uploaded') return { kind: 'not-yet' };
        if (status === 403 && body?.error === 'not_allowed') return { kind: 'gone' };
      }
      return { kind: 'failed' };
    }
    const path = reply.data?.path;
    const base = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    // A voice note's file is in voice-notes, a video note's in video-notes (DECISIONS 2026-12-28).
    const signed = /^\/storage\/v1\/object\/sign\/(voice|video)-notes\//;
    if (typeof path !== 'string' || !signed.test(path) || !base) return { kind: 'failed' };
    const life =
      typeof reply.data?.expires_in === 'number'
        ? Math.min(reply.data.expires_in * 1000, URL_LIFE_MS)
        : URL_LIFE_MS;
    return { kind: 'url', url: `${base.replace(/\/+$/, '')}${path}`, expiresAt: now + life - URL_MARGIN_MS };
  } catch {
    return { kind: 'failed' };
  }
}

/** The same URL, asking the browser to save the file rather than play it. */
export const downloadUrl = (url: string) => `${url}&download=`;

/**
 * Whether this browser may play a note recorded as `mime` (brief §10: check `canPlayType`), asked
 * with the type as stored (container and codecs). Only a plain "no" rules it out: "maybe" is worth
 * a try, and a failed try still offers the download.
 */
export function canPlay(
  mime: string,
  probe: (type: string) => string = (type) =>
    document.createElement(type.startsWith('video/') ? 'video' : 'audio').canPlayType(type),
): boolean {
  return probe(mime) !== '';
}

/** Whether a note is a video note (DECISIONS 2026-12-28), by its stored type. */
export const isVideo = (mime: string) => mime.toLowerCase().startsWith('video/');

/** The day a video note leaves the coach's sight: `VIDEO_KEPT_DAYS` after it was sent. */
export function videoKeptUntil(sentAt: string): Date | null {
  const sent = Date.parse(sentAt);
  return Number.isFinite(sent) ? new Date(sent + VIDEO_KEPT_DAYS * 24 * 60 * 60 * 1000) : null;
}
