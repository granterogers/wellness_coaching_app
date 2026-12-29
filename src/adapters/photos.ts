import { localUserId } from './auth';
import { supabase } from './supabase';
import { PHOTO_BUCKET, photoOwner } from '@/shared/photo';

/**
 * Profile photos, ready to show (DECISIONS 2026-12-29). Each is downloaded with the reader's own
 * session, so the storage policies decide who may (the person; a coach whose link they accepted),
 * and the app makes no link to one. A path is never rewritten (a new photo is a new file), so each
 * is fetched once and kept for the life of the page as an object URL, under its path.
 *
 * The signed-in person's own photo is also kept on this device (Cache Storage), so Me shows it
 * offline and without a flash; anyone else's (a client's, on the coach's screens) is fetched past
 * the browser's HTTP cache (`no-store`), so it never touches the disk. Signing out empties every
 * runtime cache (`clearLocalData`).
 */
export const CACHE = 'profile-photo-v1';
/** Object URLs kept at most (a long roster's photos twice over); the oldest go first. */
export const KEEP_URLS = 200;
/** A download with no answer by then is tried again later. */
const DOWNLOAD_TIMEOUT_MS = 30_000;

const urls = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();
const dropped = new Set<(path: string) => void>();

/**
 * Called with each path whose URL is let go (revoked), so whoever holds the URL (Avatar's query)
 * forgets it too and asks again if the photo is still wanted. Returns the way to stop listening.
 */
export function onPhotoDropped(listener: (path: string) => void): () => void {
  dropped.add(listener);
  return () => {
    dropped.delete(listener);
  };
}

/** Lets go of the URL kept for `path`, if any. */
function drop(path: string): void {
  const url = urls.get(path);
  if (url === undefined) return;
  urls.delete(path);
  URL.revokeObjectURL(url);
  for (const listener of dropped) listener(path);
}

/** The key a photo is kept under: same-origin, never fetched. */
function keyFor(path: string): string {
  return new URL(`/__profile-photo/${path}`, globalThis.location.origin).toString();
}

async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(CACHE);
  } catch {
    return null;
  }
}

const isOwn = (path: string) => {
  const me = localUserId();
  return me !== null && photoOwner(path) === me.toLowerCase();
};

function remember(path: string, blob: Blob): string {
  const known = urls.get(path);
  if (known) return known;
  const url = URL.createObjectURL(blob);
  urls.set(path, url);
  for (const old of [...urls.keys()].slice(0, Math.max(0, urls.size - KEEP_URLS))) drop(old);
  return url;
}

async function keep(path: string, blob: Blob): Promise<void> {
  const cache = await openCache();
  if (!cache) return;
  try {
    // One photo of their own is all anyone needs: the one replaced goes.
    for (const old of await cache.keys()) await cache.delete(old);
    await cache.put(
      keyFor(path),
      new Response(blob, { headers: { 'content-type': blob.type || 'image/jpeg' } }),
    );
  } catch {
    // Out of room: it still shows, from memory.
  }
}

async function kept(path: string): Promise<Blob | null> {
  const cache = await openCache();
  const hit = await cache?.match(keyFor(path)).catch(() => undefined);
  return hit ? await hit.blob().catch(() => null) : null;
}

/** A refusal or a missing file: Storage answers 4xx for both (a policy hides what it refuses). */
function isAnswer(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('status' in error)) return false;
  const status = error.status;
  return typeof status === 'number' && status >= 400 && status < 500;
}

export class PhotoUnavailable extends Error {
  constructor() {
    super('Photo: no answer');
    this.name = 'PhotoUnavailable';
  }
}

async function fetchPhoto(path: string): Promise<string | null> {
  const own = isOwn(path);
  if (own) {
    const local = await kept(path);
    if (local) return remember(path, local);
  }
  const sb = await supabase();
  const { data, error } = await sb.storage
    .from(PHOTO_BUCKET)
    .download(path, {}, { cache: 'no-store', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (error) {
    if (isAnswer(error)) return null;
    // No answer (offline, a timeout): tried again later.
    throw new PhotoUnavailable();
  }
  // Only a picture is shown.
  if (data.type !== '' && !data.type.startsWith('image/')) return null;
  if (own) await keep(path, data);
  return remember(path, data);
}

/**
 * The photo at `path` as a URL to show; null when there is none to show (gone, or not this
 * reader's to see). Throws when the server can't be reached, so the caller can try again.
 */
export function loadPhoto(path: string): Promise<string | null> {
  const known = urls.get(path);
  if (known) return Promise.resolve(known);
  let running = inFlight.get(path);
  if (!running) {
    running = fetchPhoto(path).finally(() => {
      inFlight.delete(path);
    });
    inFlight.set(path, running);
  }
  return running;
}

/** A photo just made on this device, shown at once and kept, so it isn't downloaded again. */
export async function rememberPhoto(path: string, blob: Blob): Promise<string> {
  const url = remember(path, blob);
  if (isOwn(path)) await keep(path, blob);
  return url;
}

/** Lets go of the person's own photos kept in memory, but `except` (the one now theirs). */
export function forgetOwnPhotosInMemory(except: string | null = null): void {
  for (const path of [...urls.keys()]) if (path !== except && isOwn(path)) drop(path);
}

/** The person removed their photo: this device keeps none of theirs. */
export async function forgetOwnPhoto(): Promise<void> {
  forgetOwnPhotosInMemory();
  const cache = await openCache();
  if (!cache) return;
  for (const old of await cache.keys().catch(() => [])) await cache.delete(old).catch(() => false);
}

/** Tests only: forget what is kept in memory. */
export function forgetPhotosInMemory(): void {
  for (const url of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
  inFlight.clear();
}
