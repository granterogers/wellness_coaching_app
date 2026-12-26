// practice-audio-url (DECISIONS 2026-12-26): a short-lived URL for a practice's recording, such as
// a guided Yoga Nidra. Postgres decides, with the caller's own JWT (public.practice_audio_to_play:
// the practice's coach at AAL2, or a client with it in a programme they may read), and names the
// file; only then is it signed, with the service-role key, for at most 600 s. Storage would sign
// for any lifetime with the caller's own session, and such a link would outlive their access
// (rls-auditor, 2026-12-26), so clients have no direct read and the cap is here. The app downloads
// the whole file within that time and plays it from the device. The answer is the signed path,
// relative to the project's URL. Kept free of Deno APIs so it can be tested with fakes.
import { corsHeaders, corsOrigin, json } from './invite.ts';

/** The longest a signed URL lives. */
export const MAX_EXPIRY_S = 600;

export interface HearDeps {
  /**
   * The practice's file, as Postgres answers the caller's JWT: null when it has none (or its upload
   * hasn't landed), 'refused' when the caller may not read the practice (or it doesn't exist),
   * 'unauthorised' when the token is.
   */
  pathFor(practiceId: string): Promise<string | null | 'refused' | 'unauthorised'>;
  /** Signs the file for this many seconds: the signed path, `/object/sign/…?token=…`. Throws on failure. */
  sign(path: string, expiresIn: number): Promise<string>;
  allowedOrigins: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A recording's file name, as the bucket's policies allow it: `{coach uuid}/{uuid}.{ext}`. */
const FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a|ogg|webm)$/;

export async function handlePracticeAudioUrl(req: Request, deps: HearDeps): Promise<Response> {
  const origin = corsOrigin(req, deps.allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' }, origin);
  if (!/^Bearer\s+\S+$/i.test(req.headers.get('authorization') ?? '')) {
    return json(401, { error: 'unauthorised' }, origin);
  }
  const body = (await req.json().catch(() => null)) as { practice_id?: unknown } | null;
  const id = body?.practice_id;
  if (typeof id !== 'string' || !UUID.test(id)) return json(400, { error: 'invalid_request' }, origin);

  const path = await deps.pathFor(id);
  if (path === 'unauthorised') return json(401, { error: 'unauthorised' }, origin);
  if (path === 'refused') return json(403, { error: 'not_allowed' }, origin);
  if (path === null) return json(404, { error: 'no_recording' }, origin);
  // Only a recording, whatever Postgres said: this key can sign anything in the bucket.
  if (!FILE.test(path)) throw new Error('unexpected path');

  const signed = await deps.sign(path, MAX_EXPIRY_S);
  if (!signed.startsWith('/object/sign/practice-audio/')) throw new Error('unexpected signed path');
  return json(200, { path: `/storage/v1${signed}`, expires_in: MAX_EXPIRY_S }, origin);
}
