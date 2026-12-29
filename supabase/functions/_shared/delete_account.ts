// delete-account (brief §8, §15): a client deletes their own account. Who is asking comes from
// Postgres, reading the caller's own JWT (public.my_account), so this never acts on an id taken
// from the request. Only a client may: the coach's account is offboarded by script (a trigger
// refuses it anyway). Order: the voice- and video-note files (two buckets, DECISIONS 2026-12-28)
// and the profile photos (DECISIONS 2026-12-29) through the Storage API (SQL can't delete them,
// and a trigger keeps the profile while any remain), then the auth user, whose deletion cascades
// to every row (profile, links, programmes, ticks, notes). Kept free of Deno APIs so it can be
// tested with fakes.
import { corsHeaders, corsOrigin, json } from './invite.ts';
import { type NoteBucket, PERSON_BUCKETS, type PersonBucket } from './note_buckets.ts';

export type { NoteBucket, PersonBucket };

export interface Account {
  id: string;
  role: string;
}

export interface DeleteDeps {
  /** The caller, as Postgres sees their JWT: null when they have no profile, 'unauthorised' when refused. */
  whoAmI(): Promise<Account | null | 'unauthorised'>;
  /**
   * The caller's sign-in account id, as Auth sees their JWT: null when the account no longer
   * exists, 'unauthorised' when its session has ended.
   */
  authUserId(): Promise<string | null | 'unauthorised'>;
  /**
   * Up to a page of paths under `{id}/` in this bucket; a folder ends in `/`. Throws when it can't
   * tell.
   */
  listFiles(id: string, bucket: PersonBucket): Promise<string[]>;
  /** Removes these paths from this bucket. Throws on failure. */
  removeFiles(paths: string[], bucket: PersonBucket): Promise<void>;
  /** Deletes the auth user (and, by cascade, every row). True when it's gone; false when refused. */
  deleteUser(id: string): Promise<boolean>;
  allowedOrigins: string[];
  log?: (message: string) => void;
  /** Milliseconds, for the time budget (tests pass a fake clock). */
  now?: () => number;
}

/** The body the app sends: a deliberate request, never an accidental one. */
export const CONFIRM = 'delete my account';
/** At most this many pages of files (a page is up to 100): far beyond a year of voice notes. */
const MAX_PAGES = 200;
/**
 * No step starts after this long, so with each call's own 10 s limit the function always answers
 * before the app stops waiting (30 s): an answer of "try again" then means it really stopped.
 */
export const BUDGET_MS = 18_000;

class OutOfTime extends Error {
  override name = 'OutOfTime';
}

type Log = (message: string) => void;

/** Removes every file under the person's folder in each bucket, page by page, until it's empty. */
async function removeAllFiles(id: string, deps: DeleteDeps, log: Log, inTime: () => void): Promise<boolean> {
  for (const bucket of PERSON_BUCKETS) {
    if (!(await removeBucketFiles(id, bucket, deps, log, inTime))) return false;
  }
  return true;
}

async function removeBucketFiles(
  id: string,
  bucket: PersonBucket,
  deps: DeleteDeps,
  log: Log,
  inTime: () => void,
): Promise<boolean> {
  let before = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    inTime();
    const paths = await deps.listFiles(id, bucket);
    if (paths.length === 0) return true;
    // The app never makes folders inside a person's folder; one made by hand needs removing by hand.
    if (paths.some((p) => p.endsWith('/'))) {
      log(`delete-account: a folder inside the ${bucket} folder needs removing by hand`);
      return false;
    }
    // Storage answers 200 even when nothing could be removed: the same listing twice means stuck.
    const listing = paths.join('\n');
    if (listing === before) return false;
    before = listing;
    // Never anything outside this person's own folder, whatever the listing says.
    if (!paths.every((p) => p.startsWith(`${id}/`) && !p.includes('..'))) return false;
    inTime();
    await deps.removeFiles(paths, bucket);
  }
  return false;
}

export async function handleDeleteAccount(req: Request, deps: DeleteDeps): Promise<Response> {
  const origin = corsOrigin(req, deps.allowedOrigins);
  const log = deps.log ?? ((m: string) => console.error(m));
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' }, origin);
  if (!/^Bearer\s+\S+$/i.test(req.headers.get('authorization') ?? '')) {
    return json(401, { error: 'unauthorised' }, origin);
  }
  const body = (await req.json().catch(() => null)) as { confirm?: unknown } | null;
  if (body?.confirm !== CONFIRM) return json(400, { error: 'invalid_request' }, origin);

  const now = deps.now ?? (() => Date.now());
  const deadline = now() + BUDGET_MS;
  const inTime = () => {
    if (now() > deadline) throw new OutOfTime();
  };
  try {
    return await deleteCaller(deps, origin, log, inTime);
  } catch (e) {
    if (!(e instanceof OutOfTime)) throw e;
    log('delete-account: out of time');
    return json(500, { error: 'try_again' }, origin);
  }
}

async function deleteCaller(
  deps: DeleteDeps,
  origin: string,
  log: Log,
  inTime: () => void,
): Promise<Response> {
  const me = await deps.whoAmI();
  if (me === 'unauthorised') return json(401, { error: 'unauthorised' }, origin);
  if (me === null) {
    // No profile: either the account is already gone, or a sign-in account was made but its invite
    // never landed. That one has no files (they need a profile) and is still this person's: delete it.
    inTime();
    const id = await deps.authUserId();
    if (id === null) return json(404, { error: 'no_account' }, origin);
    if (id === 'unauthorised') return json(401, { error: 'unauthorised' }, origin);
    inTime();
    if (await deps.deleteUser(id)) return json(200, { deleted: true }, origin);
    log('delete-account: the account could not be deleted');
    return json(500, { error: 'try_again' }, origin);
  }
  if (me.role !== 'client') return json(403, { error: 'forbidden' }, origin);

  // Twice at most: a voice note sent from another device between the sweep and the deletion
  // makes Auth refuse (the profile keeps its files), so sweep again and retry once.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (!(await removeAllFiles(me.id, deps, log, inTime))) {
        log('delete-account: files could not all be removed');
        return json(500, { error: 'try_again' }, origin);
      }
    } catch (e) {
      if (e instanceof OutOfTime) throw e;
      log(`delete-account: storage failed (${e instanceof Error ? e.name : 'error'})`);
      return json(500, { error: 'try_again' }, origin);
    }
    inTime();
    if (await deps.deleteUser(me.id)) return json(200, { deleted: true }, origin);
  }
  log('delete-account: the account could not be deleted');
  return json(500, { error: 'try_again' }, origin);
}
