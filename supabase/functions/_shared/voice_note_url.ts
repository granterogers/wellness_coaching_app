// voice-note-url (brief §10, §15): a short-lived URL for a voice or video note the coach may hear
// or see. Postgres decides, with the coach's own JWT (public.voice_note_to_play: AAL2, a link that
// lets them hear it then, the note's consent, nothing from before its latest withdrawal), and names
// the file; only then is it signed, with the service-role key, for at most 600 s. Storage would
// sign for any lifetime, so the cap is here (DECISIONS 2026-12-15). The answer is the signed path,
// relative to the project's URL, so the app joins it to the URL it already uses. Kept free of Deno
// APIs so it can be tested with fakes.
import { corsHeaders, corsOrigin, json } from './invite.ts';

/** The longest a signed URL lives (brief §15). */
export const MAX_EXPIRY_S = 600;

export interface PlayDeps {
  /**
   * The note's file, as Postgres answers the caller's JWT: null while its upload hasn't landed,
   * 'refused' when the caller may not hear it (or it doesn't exist), 'unauthorised' when the token is.
   */
  pathFor(noteId: number): Promise<string | null | 'refused' | 'unauthorised'>;
  /** Signs the file for this many seconds: the signed path, `/object/sign/…?token=…`. Throws on failure. */
  sign(path: string, expiresIn: number): Promise<string>;
  allowedOrigins: string[];
}

/**
 * A voice- or video-note file name, as the storage policies allow it:
 * `{client uuid}/{uuid}.m4a|mp4|webm` (video notes, DECISIONS 2026-12-28, are .mp4 or WebM).
 */
const FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f-]{36}\.(m4a|mp4|webm)$/;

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

  const path = await deps.pathFor(noteId);
  if (path === 'unauthorised') return json(401, { error: 'unauthorised' }, origin);
  if (path === 'refused') return json(403, { error: 'not_allowed' }, origin);
  if (path === null) return json(404, { error: 'not_uploaded' }, origin);
  // Only a voice-note file, whatever Postgres said: this key can sign anything in the bucket.
  if (!FILE.test(path)) throw new Error('unexpected path');

  const signed = await deps.sign(path, MAX_EXPIRY_S);
  if (!signed.startsWith('/object/sign/voice-notes/')) throw new Error('unexpected signed path');
  return json(200, { path: `/storage/v1${signed}`, expires_in: MAX_EXPIRY_S }, origin);
}
