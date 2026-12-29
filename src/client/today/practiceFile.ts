import { get, set } from 'idb-keyval';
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
 * for each kind: when a new one would go over, the ones played longest ago go first (each play
 * counts, so a favourite stays). When the browser itself is out of room, only as many go as the new
 * one needs, and none if even all of them wouldn't make room: it still plays, from the download. A
 * play never rewrites what is kept. Where Cache Storage is missing (some private windows) they are
 * kept in memory until the app closes; signing out clears them, and when each was played
 * (`clearLocalData`).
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

/** An IndexedDB step that may be missing (some private windows) or fail: nothing, then. */
async function quietly<T>(step: () => Promise<T>): Promise<T | undefined> {
  try {
    return await step();
  } catch {
    return undefined;
  }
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

  /** In memory, where Cache Storage isn't available, the one played longest ago first. */
  const memory = new Map<string, Blob>();

  // When each kept file was last played or kept, by path (idb-keyval, which signing out clears),
  // so the ones played longest ago go first. A file with no time goes before any with one.
  const USED = `practice-file-used:${spec.cache}`;
  let used: Map<string, number> | null = null;
  async function usedTimes(): Promise<Map<string, number>> {
    if (!used) {
      const saved = (await quietly(() => get<Record<string, number>>(USED))) ?? {};
      used = new Map(Object.entries(saved));
    }
    return used;
  }
  async function touch(path: string): Promise<void> {
    const times = await usedTimes();
    const latest = Math.max(0, ...times.values());
    times.set(path, Math.max(Date.now(), latest + 1));
    await quietly(() => set(USED, Object.fromEntries(times)));
  }
  async function untouch(paths: readonly string[]): Promise<void> {
    const times = await usedTimes();
    for (const path of paths) times.delete(path);
    await quietly(() => set(USED, Object.fromEntries(times)));
  }
  /** The path a key keeps (the key is `keyFor(path)`). */
  function pathOf(key: string): string {
    return decodeURIComponent(new URL(key).pathname.slice(`/__${spec.bucket}/`.length));
  }
  /** The kept files but `key`, the one played longest ago first, with their sizes. */
  async function byAge(cache: Cache, key: string): Promise<{ request: Request; bytes: number }[]> {
    const times = await usedTimes();
    const keys = (await cache.keys()).filter((k) => k.url !== key);
    const entries = await Promise.all(
      keys.map(async (request, i) => ({
        request,
        bytes: Number((await cache.match(request))?.headers.get(SIZE) ?? 0),
        at: times.get(pathOf(request.url)) ?? Number.NEGATIVE_INFINITY,
        i,
      })),
    );
    // Cache Storage lists keys in the order they were put, which breaks ties.
    return entries.sort((a, b) => a.at - b.at || a.i - b.i).map(({ request, bytes }) => ({ request, bytes }));
  }
  /** What the browser says is left for this site, or null where it can't say. */
  async function freeBytes(): Promise<number | null> {
    const storage =
      typeof navigator === 'undefined' ? undefined : (navigator.storage as StorageManager | undefined);
    if (typeof storage?.estimate !== 'function') return null;
    const e = await storage.estimate().catch(() => null);
    return e?.quota !== undefined && e.usage !== undefined ? e.quota - e.usage : null;
  }

  async function openCache(): Promise<Cache | null> {
    try {
      return typeof caches === 'undefined' ? null : await caches.open(spec.cache);
    } catch {
      return null;
    }
  }

  /** A kept file, which this counts as played (`touch`) unless it is only `peek`ed at. */
  async function kept(path: string, { peek = false }: { peek?: boolean } = {}): Promise<Blob | null> {
    const cache = await openCache();
    if (!cache) {
      const blob = memory.get(path) ?? null;
      if (blob && !peek) {
        memory.delete(path);
        memory.set(path, blob);
      }
      return blob;
    }
    const hit = await cache.match(keyFor(path)).catch(() => undefined);
    const blob = hit ? await hit.blob().catch(() => null) : null;
    if (blob && !peek) await touch(path);
    return blob;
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
        // The browser's own room is smaller than our budget. Let go of just enough of the ones
        // played longest ago for this one (by the browser's own estimate, else its whole size) and
        // try once more; if even all of them wouldn't make room, keep them all: this one still
        // plays, from the download.
        const free = await freeBytes();
        let need = free === null ? blob.size : blob.size - free;
        const older = await byAge(cache, key);
        if (need <= 0 || need > older.reduce((n, o) => n + o.bytes, 0)) return;
        const gone: string[] = [];
        for (const o of older) {
          if (gone.length > 0 && need <= 0) break;
          await cache.delete(o.request);
          gone.push(pathOf(o.request.url));
          need -= o.bytes;
        }
        await untouch(gone);
        if (
          !(await put().then(
            () => true,
            () => false,
          ))
        )
          return;
      }
      await touch(path);
      // Over our own budget: the ones played longest ago go, never the one just kept.
      const older = await byAge(cache, key);
      let total = older.reduce((n, o) => n + o.bytes, blob.size);
      const gone: string[] = [];
      for (const o of older) {
        if (total <= limits.keepBytes) break;
        await cache.delete(o.request);
        gone.push(pathOf(o.request.url));
        total -= o.bytes;
      }
      if (gone.length > 0) await untouch(gone);
    } catch {
      // Out of room: it still plays this time, from the download.
    }
  }

  /** Lets go of a kept file that won't play, so the next try downloads it afresh. */
  async function forget(path: string): Promise<void> {
    memory.delete(path);
    const cache = await openCache();
    await cache?.delete(keyFor(path)).catch(() => false);
    await untouch([path]);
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

  /** The response's body, counted as it streams in, saying how much has come (when its length is known). */
  function body(res: Response, onProgress?: (share: number) => void): Promise<Blob> {
    const total = Number(res.headers.get('content-length') ?? 0);
    if (!onProgress || !res.body || !(total > 0) || typeof TransformStream === 'undefined') return res.blob();
    let got = 0;
    const counted = res.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(part, out) {
          got += part.byteLength;
          onProgress(Math.min(1, got / total));
          out.enqueue(part);
        },
      }),
    );
    return new Response(counted, { headers: res.headers }).blob();
  }

  async function download(
    practiceId: string,
    filePath: string,
    onProgress?: (share: number) => void,
  ): Promise<Fetched> {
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
    const blob = await body(res, onProgress);
    // Only its own kind is kept: anything else would fail on every play.
    if (!blob.type.startsWith(spec.type)) return { kind: 'failed' };
    // Kept under the file the link names, found as itself once the practice is read again.
    await keep(stored, blob);
    return { kind: 'blob', blob };
  }

  /**
   * The file at `filePath` of practice `practiceId`, from this device or downloaded now; a download
   * says how far it has come through `onProgress` (0 to 1), when the answer gives its length.
   */
  async function load(
    practiceId: string,
    filePath: string,
    onProgress?: (share: number) => void,
  ): Promise<PracticeFile> {
    try {
      const local = await kept(filePath);
      if (local) return { kind: 'ready', url: URL.createObjectURL(local) };
      let running = inFlight.get(filePath);
      if (!running) {
        running = download(practiceId, filePath, onProgress).finally(() => {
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
      used = null;
    },
  };
}
