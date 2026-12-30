// practice-audio-url (DECISIONS 2026-12-26): a short-lived URL for a practice's recording, such as
// a guided Yoga Nidra, or (DECISIONS 2026-12-29, `"kind": "video"`) its demo video. Postgres
// decides, with the caller's own JWT (public.practice_audio_to_play or practice_video_to_play: the
// practice's coach at AAL2, or a client with it in a programme they may read), and names the file;
// only then is it signed, with the service-role key, for at most 600 s. Storage would sign for any
// lifetime with the caller's own session, and such a link would outlive their access (rls-auditor,
// 2026-12-26), so clients have no direct read and the cap is here. The app downloads the whole file
// within that time and plays it from the device. The answer is the signed path, relative to the
// project's URL. Kept free of Deno APIs so it can be tested with fakes.
import { corsHeaders, corsOrigin, json } from './invite.ts';
import { noteSigned } from './usage.ts';

/** The longest a signed URL lives. */
export const MAX_EXPIRY_S = 600;

/** What a practice may carry: its recording, or its demo video. */
export type PracticeFileKind = 'audio' | 'video';

/** Each kind's bucket, and its file names as the bucket's policies allow them: `{coach uuid}/{uuid}.{ext}`. */
export const PRACTICE_FILES: Record<PracticeFileKind, { bucket: string; file: RegExp }> = {
  audio: {
    bucket: 'practice-audio',
    file: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a)$/,
  },
  video: {
    bucket: 'practice-video',
    file: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/,
  },
};

export interface HearDeps {
  /**
   * The practice's file of this kind, as Postgres answers the caller's JWT: null when it has none
   * (or its upload hasn't landed), 'refused' when the caller may not read the practice (or it
   * doesn't exist), 'unauthorised' when the token is.
   */
  pathFor(practiceId: string, kind: PracticeFileKind): Promise<string | null | 'refused' | 'unauthorised'>;
  /**
   * Signs the file in this bucket for this many seconds: the signed path, `/object/sign/…?token=…`.
   * Throws on failure.
   */
  sign(path: string, expiresIn: number, bucket: string): Promise<string>;
  /**
   * A file was just signed for download: counted into the month's download estimate
   * (DECISIONS 2026-12-30). Called after a successful sign only; never waited on, never fails the answer.
   */
  onSigned?(bucket: string, path: string): void;
  allowedOrigins: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function handlePracticeAudioUrl(req: Request, deps: HearDeps): Promise<Response> {
  const origin = corsOrigin(req, deps.allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' }, origin);
  if (!/^Bearer\s+\S+$/i.test(req.headers.get('authorization') ?? '')) {
    return json(401, { error: 'unauthorised' }, origin);
  }
  const body = (await req.json().catch(() => null)) as { practice_id?: unknown; kind?: unknown } | null;
  const id = body?.practice_id;
  if (typeof id !== 'string' || !UUID.test(id)) return json(400, { error: 'invalid_request' }, origin);
  // A recording unless a video is asked for (the app before demo videos sends no kind).
  const kind = body?.kind === undefined ? 'audio' : body.kind;
  if (kind !== 'audio' && kind !== 'video') return json(400, { error: 'invalid_request' }, origin);
  const { bucket, file } = PRACTICE_FILES[kind];

  const path = await deps.pathFor(id, kind);
  if (path === 'unauthorised') return json(401, { error: 'unauthorised' }, origin);
  if (path === 'refused') return json(403, { error: 'not_allowed' }, origin);
  if (path === null) return json(404, { error: kind === 'audio' ? 'no_recording' : 'no_video' }, origin);
  // Only a file of that kind, whatever Postgres said: this key can sign anything in the bucket.
  if (!file.test(path)) throw new Error('unexpected path');

  const signed = await deps.sign(path, MAX_EXPIRY_S, bucket);
  if (!signed.startsWith(`/object/sign/${bucket}/`)) throw new Error('unexpected signed path');
  noteSigned(deps.onSigned, bucket, path);
  return json(200, { path: `/storage/v1${signed}`, expires_in: MAX_EXPIRY_S }, origin);
}
