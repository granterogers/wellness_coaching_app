import { supabase } from '@/adapters/supabase';

/**
 * A practice's recording, ready to play (DECISIONS 2026-12-26). The `practice-audio-url` Edge
 * Function signs the file for at most 10 minutes once Postgres says this person may read the
 * practice. The whole file is then downloaded and kept on this device, so a long recording plays to
 * its end whatever the link's lifetime, a pause or a seek needs no network, and a second play costs
 * no bandwidth from the coach's free allowance. At most KEEP recordings are kept, under their storage
 * path (the link changes with every call): the least recently played go first.
 */
export type Recording =
  | { kind: 'ready'; url: string }
  /** No connection, and not kept on this device. */
  | { kind: 'offline' }
  /** No recording, or no longer this person's to hear. */
  | { kind: 'none' }
  | { kind: 'failed' };

const CACHE = 'practice-audio-v1';
export const KEEP = 3;
const TIMEOUT_MS = 15_000;
const SIGNED = '/storage/v1/object/sign/practice-audio/';

interface FunctionsErrorLike {
  name?: unknown;
  context?: unknown;
}

/** The key a recording is kept under: same-origin, never fetched. */
function keyFor(path: string): string {
  return new URL(`/__practice-audio/${path}`, globalThis.location.origin).toString();
}

/** In memory, where Cache Storage isn't available (some private windows). */
const memory = new Map<string, Blob>();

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
  if (!hit) return null;
  const blob = await hit.blob().catch(() => null);
  // Played again: to the back of the queue, so it is kept longest.
  if (blob) await keep(path, blob);
  return blob;
}

async function keep(path: string, blob: Blob): Promise<void> {
  const cache = await openCache();
  if (!cache) {
    memory.delete(path);
    memory.set(path, blob);
    while (memory.size > KEEP) memory.delete(memory.keys().next().value as string);
    return;
  }
  try {
    const key = keyFor(path);
    await cache.delete(key);
    await cache.put(key, new Response(blob, { headers: { 'content-type': blob.type || 'audio/mpeg' } }));
    // Cache Storage lists keys in the order they were put.
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) await cache.delete(old);
  } catch {
    // Out of room: it still plays this time, from memory.
  }
}

/** Ask the function for a signed path, or say why not. */
async function sign(practiceId: string): Promise<{ path: string } | Exclude<Recording, { kind: 'ready' }>> {
  const sb = await supabase();
  const reply = await sb.functions.invoke<{ path?: unknown }>('practice-audio-url', {
    body: { practice_id: practiceId },
    timeout: TIMEOUT_MS,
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
  return typeof path === 'string' && path.startsWith(SIGNED) ? { path } : { kind: 'failed' };
}

/** The recording at `audioPath` of practice `practiceId`, from this device or downloaded now. */
export async function loadRecording(practiceId: string, audioPath: string): Promise<Recording> {
  try {
    const local = await kept(audioPath);
    if (local) return { kind: 'ready', url: URL.createObjectURL(local) };
    if (!navigator.onLine) return { kind: 'offline' };
    const signed = await sign(practiceId);
    if (!('path' in signed)) return signed;
    const base = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    if (!base) return { kind: 'failed' };
    const res = await fetch(`${base.replace(/\/+$/, '')}${signed.path}`);
    if (!res.ok) return { kind: 'failed' };
    const blob = await res.blob();
    await keep(audioPath, blob);
    return { kind: 'ready', url: URL.createObjectURL(blob) };
  } catch {
    return !navigator.onLine ? { kind: 'offline' } : { kind: 'failed' };
  }
}
