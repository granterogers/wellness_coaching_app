import { supabase } from '@/adapters/supabase';

/**
 * A practice's file, ready to play: its recording (DECISIONS 2026-12-26) or its demo video
 * (2026-12-29). The `practice-audio-url` Edge Function signs the file for at most 10 minutes once
 * Postgres says this person may read the practice. The whole file is then downloaded and kept on
 * this device, so it plays to its end whatever the link's lifetime, a pause or a seek needs no
 * network, it plays offline once kept, and a second play costs no bandwidth from the coach's free
 * allowance.
 *
 * Kept under its storage path (the link changes with every call), up to `limits.keepBytes` in all
 * for each kind: when a new one would go over, the longest kept go first. A play never rewrites what
 * is kept. Where Cache Storage is missing (some private windows) they are kept in memory until the
 * app closes; signing out clears them (`clearLocalData`).
 */
export type PracticeFile =
  | { kind: 'ready'; url: string }
  /** No connection, and not kept on this device. */
  | { kind: 'offline' }
  /** No file, or no longer this person's to play. */
  | { kind: 'none' }
  | { kind: 'failed' };

export interface PracticeFileSpec {
  /** The Cache Storage name. */
  cache: string;
  /** The bucket the signed link must name (and the kept files' key prefix). */
  bucket: string;
  /** What the function is asked for besides the practice; nothing for a recording. */
  kind?: 'video';
  /** The media type a kept file must start with, as `audio/`. */
  type: string;
  /** The media type to keep a file under when the download names none. */
  fallbackType: string;
  /** What is kept at most. */
  keepBytes: number;
}

const SIGN_TIMEOUT_MS = 15_000;
/** Long enough for a 50 MiB file on a slow connection, short enough that a stall says so. */
export const DOWNLOAD_TIMEOUT_MS = 180_000;
const SIZE = 'x-recording-bytes';

interface FunctionsErrorLike {
  name?: unknown;
  context?: unknown;
}

function timeout(ms: number): AbortSignal | null {
  return typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : null;
}

type Fetched = { kind: 'blob'; blob: Blob } | Exclude<PracticeFile, { kind: 'ready' }>;

export function practiceFiles(spec: PracticeFileSpec) {
  const SIGNED = `/storage/v1/object/sign/${spec.bucket}/`;
  /** What is kept at most; tests lower it. */
  const limits = { keepBytes: spec.keepBytes };

  /** The key a file is kept under: same-origin, never fetched. */
  function keyFor(path: string): string {
    return new URL(`/__${spec.bucket}/${path}`, globalThis.location.origin).toString();
  }

  /** In memory, where Cache Storage isn't available, in the order they were kept. */
  const memory = new Map<string, Blob>();

  async function openCache(): Promise<Cache | null> {
    try {
      return typeof caches === 'undefined' ? null : await caches.open(spec.cache);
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
          headers: { 'content-type': blob.type || spec.fallbackType, [SIZE]: String(blob.size) },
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

  /** Lets go of a kept file that won't play, so the next try downloads it afresh. */
  async function forget(path: string): Promise<void> {
    memory.delete(path);
    const cache = await openCache();
    await cache?.delete(keyFor(path)).catch(() => false);
  }

  /** Ask the function for a signed path, or say why not. */
  async function sign(
    practiceId: string,
  ): Promise<{ path: string } | Exclude<PracticeFile, { kind: 'ready' }>> {
    const sb = await supabase();
    const reply = await sb.functions.invoke<{ path?: unknown }>('practice-audio-url', {
      body: spec.kind ? { practice_id: practiceId, kind: spec.kind } : { practice_id: practiceId },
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

  /** Downloads under way, by path: a sheet closed and opened again joins the one already running. */
  const inFlight = new Map<string, Promise<Fetched>>();

  async function download(practiceId: string, filePath: string): Promise<Fetched> {
    if (!navigator.onLine) return { kind: 'offline' };
    const signed = await sign(practiceId);
    if (!('path' in signed)) return signed;
    // The coach may have replaced the file since this device last read the practice: the file the
    // link names may be kept already.
    const stored = storedPath(signed.path);
    const already = stored === filePath ? null : await kept(stored);
    if (already) return { kind: 'blob', blob: already };
    const base = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    if (!base) return { kind: 'failed' };
    const res = await fetch(`${base.replace(/\/+$/, '')}${signed.path}`, {
      signal: timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!res.ok) return { kind: 'failed' };
    const blob = await res.blob();
    // Only its own kind is kept: anything else would fail on every play.
    if (!blob.type.startsWith(spec.type)) return { kind: 'failed' };
    // Kept under the file the link names, found as itself once the practice is read again.
    await keep(stored, blob);
    return { kind: 'blob', blob };
  }

  /** The file at `filePath` of practice `practiceId`, from this device or downloaded now. */
  async function load(practiceId: string, filePath: string): Promise<PracticeFile> {
    try {
      const local = await kept(filePath);
      if (local) return { kind: 'ready', url: URL.createObjectURL(local) };
      let running = inFlight.get(filePath);
      if (!running) {
        running = download(practiceId, filePath).finally(() => {
          inFlight.delete(filePath);
        });
        inFlight.set(filePath, running);
      }
      const got = await running;
      return got.kind === 'blob' ? { kind: 'ready', url: URL.createObjectURL(got.blob) } : got;
    } catch {
      return !navigator.onLine ? { kind: 'offline' } : { kind: 'failed' };
    }
  }

  return {
    limits,
    load,
    forget,
    /** Tests only: forget what is kept in memory. */
    forgetInMemory: () => {
      memory.clear();
    },
  };
}
