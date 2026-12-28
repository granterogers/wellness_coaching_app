// purge-voice-notes (brief §15): voice and video notes go within 24 hours of that kind of consent
// being withdrawn, and video notes 30 days after they were sent (DECISIONS 2026-12-28). Called hourly by pg_cron with a shared secret (no user is involved, so no JWT).
// Postgres names the notes (public.voice_notes_to_purge); each batch's files go first, through the
// Storage API, then their rows. A failure in between leaves rows that are found again next hour
// (hidden from the coach meanwhile, by the same rule in RLS); the other order could leave a file
// with no row pointing at it, which nothing would find again. Logs counts only.

export interface DueNote {
  id: number;
  client_id: string;
  storage_path: string;
}

export interface PurgeDeps {
  listDue(max: number): Promise<DueNote[]>;
  /** Removes these files (missing ones are fine); throws when Storage fails. */
  removeFiles(paths: string[]): Promise<void>;
  /** Deletes these rows; resolves to how many went. */
  deleteRows(ids: number[]): Promise<number>;
  now(): number;
}

export const BATCH = 200;
/** Stop starting batches after this, well inside the Edge Function's wall-clock limit. */
export const BUDGET_MS = 20_000;
/** A shared secret shorter than this is treated as not set. */
export const MIN_SECRET_LENGTH = 32;

/** Removes due notes batch by batch until none are left or the time budget is spent. */
export async function purge(deps: PurgeDeps): Promise<{ removed: number; more: boolean }> {
  const started = deps.now();
  let removed = 0;
  for (;;) {
    const due = await deps.listDue(BATCH);
    if (due.length === 0) return { removed, more: false };
    await deps.removeFiles(due.map((n) => n.storage_path));
    const gone = await deps.deleteRows(due.map((n) => n.id));
    // Rows that won't go would be listed again forever: stop and let the next run try.
    if (gone === 0) throw new Error('rows not deleted');
    removed += gone;
    if (due.length < BATCH) return { removed, more: false };
    if (deps.now() - started >= BUDGET_MS) return { removed, more: true };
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
    return reply(200, result);
  } catch (e) {
    // Only this file's own messages (a step and a status); anything else by name, since a fetch
    // error's message carries the request's address (note ids).
    const own = e instanceof Error && /^(list|remove|delete) \d{3}$|^rows not deleted$/.test(e.message);
    console.error(`purge-voice-notes: ${own ? e.message : e instanceof Error ? e.name : 'error'}`);
    return reply(500, { error: 'try_again' });
  }
}
