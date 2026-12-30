// voice-note-url (brief §10, §15): a short-lived URL for a voice or video note (DECISIONS
// 2026-12-28) the coach may hear or see, each in its own bucket. Postgres
// decides, with the coach's own JWT (public.voice_note_to_play: AAL2, a link that lets them hear it
// then, voice-note consent, nothing from before the latest withdrawal), and names the file; only
// then is it signed, with the service-role key, for at most 600 s. Storage would sign for any
// lifetime, so the cap is here (DECISIONS 2026-12-15). The answer is the signed path, relative to
// the project's URL, so the app joins it to the URL it already uses. Kept free of Deno APIs so it
// can be tested with fakes.
import { corsHeaders, corsOrigin, json } from './invite.ts';
import { noteSigned } from './usage.ts';

/** The longest a signed URL lives (brief §15). */
export const MAX_EXPIRY_S = 600;

import type { NoteBucket } from './note_buckets.ts';

export type { NoteBucket };

/** A note's file and the bucket it is in (a bare path is a voice note's, in voice-notes). */
export interface NoteFile {
  bucket: NoteBucket;
  path: string;
}

export interface PlayDeps {
  /**
   * The note's file, as Postgres answers the caller's JWT: null while its upload hasn't landed,
   * 'refused' when the caller may not hear it (or it doesn't exist), 'unauthorised' when the token is.
   */
  pathFor(noteId: number): Promise<NoteFile | string | null | 'refused' | 'unauthorised'>;
  /** Signs the file for this many seconds: the signed path, `/object/sign/…?token=…`. Throws on failure. */
  sign(path: string, expiresIn: number, bucket: NoteBucket): Promise<string>;
  /**
   * A file was just signed for download: counted into the month's download estimate
   * (DECISIONS 2026-12-30). Called after a successful sign only; never waited on, never fails the answer.
   */
  onSigned?(bucket: NoteBucket, path: string): void;
  allowedOrigins: string[];
}

/**
 * A note's file name, as each bucket's storage policies allow it: `{client uuid}/{uuid}.m4a|webm`
 * for a voice note, `{client uuid}/{uuid}.mp4|webm` for a video note.
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const FILES: Record<NoteBucket, RegExp> = {
  'voice-notes': new RegExp(`^${UUID}\\/[0-9a-f-]{36}\\.(m4a|webm)$`),
  'video-notes': new RegExp(`^${UUID}\\/[0-9a-f-]{36}\\.(mp4|webm)$`),
};

export async function handleVoiceNoteUrl(req: Request, deps: PlayDeps): Promise<Response> {
  const origin = corsOrigin(req, deps.allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' }, origin);
  if (!/^Bearer\s+\S+$/i.test(req.headers.get('authorization') ?? '')) {
    return json(401, { error: 'unauthorised' }, origin);
  }
  const body = (await req.json().catch(() => null)) as { note_id?: unknown } | null;
  const noteId = body?.note_id;
  if (typeof noteId !== 'number' || !Number.isSafeInteger(noteId) || noteId <= 0) {
    return json(400, { error: 'invalid_request' }, origin);
  }

  const found = await deps.pathFor(noteId);
  if (found === 'unauthorised') return json(401, { error: 'unauthorised' }, origin);
  if (found === 'refused') return json(403, { error: 'not_allowed' }, origin);
  if (found === null) return json(404, { error: 'not_uploaded' }, origin);
  const { bucket, path } =
    typeof found === 'string' ? { bucket: 'voice-notes' as const, path: found } : found;
  // Only a note's file in one of the two buckets, whatever Postgres said: this key can sign anything.
  if (!Object.hasOwn(FILES, bucket) || !FILES[bucket].test(path)) throw new Error('unexpected path');

  const signed = await deps.sign(path, MAX_EXPIRY_S, bucket);
  if (!signed.startsWith(`/object/sign/${bucket}/`)) throw new Error('unexpected signed path');
  noteSigned(deps.onSigned, bucket, path);
  return json(200, { path: `/storage/v1${signed}`, expires_in: MAX_EXPIRY_S }, origin);
}
