import { supabase } from '@/adapters/supabase';

/**
 * A practice's recording, ready to play (DECISIONS 2026-12-26). The `practice-audio-url` Edge
 * Function signs the file for at most 10 minutes once Postgres says this person may read the
 * practice. The whole file is then downloaded and kept on this device, so a long recording plays to
 * its end whatever the link's lifetime, a pause or a seek needs no network, and a second play costs
 * no bandwidth from the coach's free allowance.
 *
 * Kept under its storage path (the link changes with every call), up to `limits.keepBytes` in all: when a
 * new one would go over, the longest kept go first. A play never rewrites what is kept. Where Cache
 * Storage is missing (some private windows) they are kept in memory until the app closes; signing
 * out clears them (`clearLocalData`).
 */
export type Recording =
  | { kind: 'ready'; url: string }
  /** No connection, and not kept on this device. */
  | { kind: 'offline' }
  /** No recording, or no longer this person's to hear. */
  | { kind: 'none' }
  | { kind: 'failed' };

export const CACHE = 'practice-audio-v1';
/** About ten 20-minute recordings at the 48 kbps mono the coach is asked to upload. */
export const KEEP_BYTES = 80 * 1024 * 1024;
/** What is kept at most; tests lower it. */
export const limits = { keepBytes: KEEP_BYTES };
const SIGN_TIMEOUT_MS = 15_000;
/** Long enough for a 50 MiB file on a slow connection, short enough that a stall says so. */
export const DOWNLOAD_TIMEOUT_MS = 180_000;
const SIGNED = '/storage/v1/object/sign/practice-audio/';
const SIZE = 'x-recording-bytes';

interface FunctionsErrorLike {
  name?: unknown;
  context?: unknown;
}

/** The key a recording is kept under: same-origin, never fetched. */
function keyFor(path: string): string {
  return new URL(`/__practice-audio/${path}`, globalThis.location.origin).toString();
}

/** In memory, where Cache Storage isn't available, in the order they were kept. */
const memory = new Map<string, Blob>();

/** Tests only: forget what is kept in memory. */
export function forgetInMemory(): void {
  memory.clear();
}

async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(CACHE);
  } catch {
    return null;
  }
}

async function kept(path: string): Promise<Blob | null> {
  const cache = await openCache();
  if (!cache) return memory.get(path) ?? null;
  const hit = await cache.match(keyFor(path)).catch(() => undefined);
  return hit ? await hit.blob().catch(() => null) : null;
}

async function keep(path: string, blob: Blob): Promise<void> {
  const cache = await openCache();
  if (!cache) {
    memory.set(path, blob);
    let total = [...memory.values()].reduce((sum, b) => sum + b.size, 0);
    for (const [old, b] of memory) {
      if (total <= limits.keepBytes || old === path) continue;
      memory.delete(old);
      total -= b.size;
    }
    return;
  }
  const key = keyFor(path);
  const put = () =>
    cache.put(
      key,
      new Response(blob, {
        headers: { 'content-type': blob.type || 'audio/mpeg', [SIZE]: String(blob.size) },
      }),
    );
  try {
    // Put first, so a put that fails for want of room never loses the copy already kept.
    try {
      await put();
    } catch {
      // The browser's own room is smaller than our budget: let the oldest go, one at a time, and
      // try again, so the newest is kept rather than downloaded again on every play.
      let kept = false;
      for (const old of await cache.keys()) {
        if (old.url === key) continue;
        await cache.delete(old);
        kept = await put().then(
          () => true,
          () => false,
        );
        if (kept) break;
      }
      if (!kept) return;
    }
    // Cache Storage lists keys in the order they were put: the oldest go first.
    const keys = await cache.keys();
    const sizes = await Promise.all(
      keys.map(async (k) => Number((await cache.match(k))?.headers.get(SIZE) ?? 0)),
    );
    let total = sizes.reduce((a, b) => a + b, 0);
    for (const [i, k] of keys.entries()) {
      if (total <= limits.keepBytes) break;
      if (k.url === key) continue;
      await cache.delete(k);
      total -= sizes[i] ?? 0;
    }
  } catch {
    // Out of room: it still plays this time, from the download.
  }
}

/** Lets go of a kept recording that won't play, so the next try downloads it afresh. */
export async function forgetRecording(path: string): Promise<void> {
  memory.delete(path);
  const cache = await openCache();
  await cache?.delete(keyFor(path)).catch(() => false);
}

/** Ask the function for a signed path, or say why not. */
async function sign(practiceId: string): Promise<{ path: string } | Exclude<Recording, { kind: 'ready' }>> {
  const sb = await supabase();
  const reply = await sb.functions.invoke<{ path?: unknown }>('practice-audio-url', {
    body: { practice_id: practiceId },
    timeout: SIGN_TIMEOUT_MS,
  });
  const error: unknown = reply.error;
  if (error) {
    const e = error as FunctionsErrorLike;
    if (e.name === 'FunctionsHttpError' && e.context instanceof Response) {
      const status = e.context.status;
      if (status === 404 || status === 403) return { kind: 'none' };
      return { kind: 'failed' };
    }
    return !navigator.onLine ? { kind: 'offline' } : { kind: 'failed' };
  }
  const path = reply.data?.path;
  return typeof path === 'string' && path.startsWith(SIGNED) && path.includes('?')
    ? { path }
    : { kind: 'failed' };
}

/** The storage path a signed link names (the practice's file now, whatever this device last saw). */
function storedPath(signedPath: string): string {
  return decodeURIComponent(signedPath.slice(SIGNED.length, signedPath.indexOf('?')));
}

function timeout(ms: number): AbortSignal | null {
  return typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : null;
}

type Fetched = { kind: 'blob'; blob: Blob } | Exclude<Recording, { kind: 'ready' }>;

/** Downloads under way, by path: a sheet closed and opened again joins the one already running. */
const inFlight = new Map<string, Promise<Fetched>>();

async function download(practiceId: string, audioPath: string): Promise<Fetched> {
  if (!navigator.onLine) return { kind: 'offline' };
  const signed = await sign(practiceId);
  if (!('path' in signed)) return signed;
  // The coach may have replaced the recording since this device last read the practice: the file
  // the link names may be kept already.
  const stored = storedPath(signed.path);
  const already = stored === audioPath ? null : await kept(stored);
  if (already) return { kind: 'blob', blob: already };
  const base = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  if (!base) return { kind: 'failed' };
  const res = await fetch(`${base.replace(/\/+$/, '')}${signed.path}`, {
    signal: timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!res.ok) return { kind: 'failed' };
  const blob = await res.blob();
  // Only audio is kept: anything else would fail on every play.
  if (!blob.type.startsWith('audio/')) return { kind: 'failed' };
  // Kept under the file the link names, found as itself once the practice is read again.
  await keep(stored, blob);
  return { kind: 'blob', blob };
}

/** The recording at `audioPath` of practice `practiceId`, from this device or downloaded now. */
export async function loadRecording(practiceId: string, audioPath: string): Promise<Recording> {
  try {
    const local = await kept(audioPath);
    if (local) return { kind: 'ready', url: URL.createObjectURL(local) };
    let running = inFlight.get(audioPath);
    if (!running) {
      running = download(practiceId, audioPath).finally(() => {
        inFlight.delete(audioPath);
      });
      inFlight.set(audioPath, running);
    }
    const got = await running;
    return got.kind === 'blob' ? { kind: 'ready', url: URL.createObjectURL(got.blob) } : got;
  } catch {
    return !navigator.onLine ? { kind: 'offline' } : { kind: 'failed' };
  }
}
