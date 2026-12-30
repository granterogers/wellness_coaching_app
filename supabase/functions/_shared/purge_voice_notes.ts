// purge-voice-notes (brief §15): voice and video notes go within 24 hours of that kind of consent
// being withdrawn, and video notes 30 days after they were sent (DECISIONS 2026-12-28). Called
// hourly by pg_cron with a shared secret (no user is involved, so no JWT). Postgres names the notes
// (public.voice_notes_to_purge); each batch's files go first, through the Storage API, from both
// note buckets (each path is one note's, so a file missing from one is fine), then their rows. A
// failure in between leaves rows that are found again next hour (hidden from the coach meanwhile,
// by the same rule in RLS). Then the files no note names (public.note_files_orphaned: a signed
// upload that landed after its row, or its account, went), and the profile photos no profile names
// (DECISIONS 2026-12-29), are removed from their buckets; then the practices' demo videos no
// practice names (DECISIONS 2026-12-29: public.practice_video_files_orphaned). Logs counts only.
import { NOTE_BUCKETS, PERSON_BUCKETS, type PersonBucket } from './note_buckets.ts';

export interface DueNote {
  id: number;
  client_id: string;
  storage_path: string;
}

/** The coach's demo videos (DECISIONS 2026-12-29): `{coach id}/{uuid}.mp4`. */
export const VIDEO_BUCKET = 'practice-video';
const VIDEO_FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/;

export interface OrphanFile {
  bucket: PersonBucket;
  path: string;
}

export interface PurgeDeps {
  listDue(max: number): Promise<DueNote[]>;
  /** Up to `max` files no note names, 15 minutes after they landed. */
  listOrphans(max: number): Promise<OrphanFile[]>;
  /**
   * Up to `max` demo videos no practice names, 15 minutes after they landed (their paths). Optional:
   * without it, no video is looked at.
   */
  listVideoOrphans?(max: number): Promise<string[]>;
  /** Removes these files from this bucket (missing ones are fine); throws when Storage fails. */
  removeFiles(paths: string[], bucket: PersonBucket | typeof VIDEO_BUCKET): Promise<void>;
  /** Deletes these rows; resolves to how many went. */
  deleteRows(ids: number[]): Promise<number>;
  now(): number;
}

export const BATCH = 200;
/** Stop starting batches after this, well inside the Edge Function's wall-clock limit. */
export const BUDGET_MS = 20_000;
/** A shared secret shorter than this is treated as not set. */
export const MIN_SECRET_LENGTH = 32;

/**
 * Removes due notes batch by batch until none are left or the time budget is spent, then the
 * files no note names, likewise, then the demo videos no practice names.
 */
export async function purge(deps: PurgeDeps): Promise<{ removed: number; orphans: number; more: boolean }> {
  const started = deps.now();
  let removed = 0;
  let orphans = 0;
  const late = () => deps.now() - started >= BUDGET_MS;
  for (;;) {
    const due = await deps.listDue(BATCH);
    if (due.length === 0) break;
    const paths = due.map((n) => n.storage_path);
    for (const bucket of NOTE_BUCKETS) await deps.removeFiles(paths, bucket);
    const gone = await deps.deleteRows(due.map((n) => n.id));
    // Rows that won't go would be listed again forever: stop and let the next run try.
    if (gone === 0) throw new Error('rows not deleted');
    removed += gone;
    if (due.length < BATCH) break;
    if (late()) return { removed, orphans, more: true };
  }
  for (;;) {
    if (late()) return { removed, orphans, more: true };
    const found = await deps.listOrphans(BATCH);
    if (found.length === 0) break;
    // Only ever from a bucket of people's own files, whatever the list says.
    for (const bucket of PERSON_BUCKETS) {
      const paths = found.filter((f) => f.bucket === bucket).map((f) => f.path);
      if (paths.length > 0) await deps.removeFiles(paths, bucket);
      orphans += paths.length;
    }
    if (found.length < BATCH) break;
  }
  if (!deps.listVideoOrphans) return { removed, orphans, more: false };
  for (;;) {
    if (late()) return { removed, orphans, more: true };
    const found = await deps.listVideoOrphans(BATCH);
    // Only ever a demo video's name, whatever the list says.
    const paths = found.filter((p) => VIDEO_FILE.test(p));
    if (paths.length > 0) await deps.removeFiles(paths, VIDEO_BUCKET);
    orphans += paths.length;
    if (found.length < BATCH) return { removed, orphans, more: false };
  }
}

/** Compares in constant time; false when the expected secret isn't set properly. */
export function secretMatches(given: string | null, expected: string): boolean {
  if (expected.length < MIN_SECRET_LENGTH || given === null) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

export async function handlePurge(
  req: Request,
  { secret, deps }: { secret: string; deps: PurgeDeps },
): Promise<Response> {
  if (secret.length < MIN_SECRET_LENGTH) return reply(503, { error: 'not_configured' });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  if (!secretMatches(req.headers.get('x-cron-secret'), secret)) return reply(401, { error: 'unauthorised' });
  try {
    const result = await purge(deps);
    if (result.removed > 0) console.log(`purge-voice-notes: removed ${result.removed}`);
    if (result.orphans > 0) console.log(`purge-voice-notes: removed ${result.orphans} files no note named`);
    return reply(200, result);
  } catch (e) {
    // Only this file's own messages (a step and a status); anything else by name, since a fetch
    // error's message carries the request's address (note ids).
    const own = e instanceof Error && /^(list|remove|delete) \d{3}$|^rows not deleted$/.test(e.message);
    console.error(`purge-voice-notes: ${own ? e.message : e instanceof Error ? e.name : 'error'}`);
    return reply(500, { error: 'try_again' });
  }
}
