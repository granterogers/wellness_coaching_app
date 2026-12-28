/**
 * Backs up or restores the voice-notes bucket (brief §16: pg_dump doesn't include Storage files).
 *   pnpm tsx scripts/backup/voice-notes.ts backup <directory>
 *   pnpm tsx scripts/backup/voice-notes.ts restore <directory>
 * Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment (a GitHub secret in
 * backup.yml; never in the repo or the front end). backup writes every file under <directory>/files
 * with a manifest (path, size, SHA-256), leaving out video notes (they go 30 days after they are
 * sent, DECISIONS 2026-12-28, and the free plan's egress is better spent elsewhere); restore checks
 * the manifest, then uploads each file the
 * target doesn't have and refuses one it has with different bytes. Prints counts only, never paths
 * (they name clients).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUCKET = 'voice-notes';
const PAGE = 1000;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export interface Store {
  url: string;
  key: string;
  fetch: Fetch;
}
export interface Entry {
  path: string;
  size: number;
  sha256: string;
}

function headers(store: Store, extra: Record<string, string> = {}): Record<string, string> {
  return { apikey: store.key, authorization: `Bearer ${store.key}`, ...extra };
}

/** A storage path is `{client id}/{file}`: anything else (absolute, `..`, empty parts) is refused. */
export function safePath(path: string): string {
  const parts = path.split('/');
  if (parts.length < 2 || parts.some((p) => p === '' || p === '.' || p === '..' || p.includes('\\'))) {
    throw new Error('the bucket holds a path the backup refuses');
  }
  return path;
}

interface Listed {
  name: string;
  id: string | null;
  metadata?: { mimetype?: unknown } | null;
}

/** A listed file that is a video note's. */
export function isVideo(item: Listed): boolean {
  const type = item.metadata?.mimetype;
  return typeof type === 'string' && type.startsWith('video/');
}

/**
 * Every file in the bucket, walking folders (Storage lists one level at a time, in pages), or only
 * those `keep` accepts.
 */
export async function listAll(
  store: Store,
  prefix = '',
  keep: (item: Listed) => boolean = () => true,
): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ;) {
    const res = await store.fetch(`${store.url}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: headers(store, { 'content-type': 'application/json' }),
      body: JSON.stringify({ prefix, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!res.ok) throw new Error(`listing the bucket failed (HTTP ${String(res.status)})`);
    const page = (await res.json()) as Listed[];
    for (const item of page) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      // Folders have no id; Storage's placeholder for an empty folder isn't a file of ours.
      if (item.id === null) out.push(...(await listAll(store, path, keep)));
      else if (item.name !== '.emptyFolderPlaceholder' && keep(item)) out.push(safePath(path));
    }
    // On by what came back, until an empty page, so a server that caps pages below the limit asked
    // for is still walked to the end.
    if (page.length === 0) return out;
    offset += page.length;
  }
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A file's API address, each segment encoded. */
function objectUrl(store: Store, path: string): string {
  return `${store.url}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * The file's bytes, or null when Storage says it has none (400, 404, or local Storage's 500 for a
 * listed file whose bytes are gone). Anything else (429, 502, 503) is an error, never "missing".
 */
async function fetchFile(store: Store, path: string): Promise<Uint8Array | null> {
  const res = await store.fetch(objectUrl(store, path), { headers: headers(store) });
  if ([400, 404, 500].includes(res.status)) return null;
  if (!res.ok) throw new Error(`a download failed (HTTP ${String(res.status)})`);
  return new Uint8Array(await res.arrayBuffer());
}

async function download(store: Store, path: string): Promise<Uint8Array> {
  const bytes = await fetchFile(store, path);
  // A listed file with no bytes means Storage lost it: the weekly backup fails, loudly.
  if (!bytes) throw new Error('a listed file has no bytes');
  return bytes;
}

export function parseManifest(text: string): Entry[] {
  return text
    .split('\n')
    .filter((l) => l !== '')
    .map((line) => {
      const [path = '', size = '', hash = ''] = line.split('\t');
      if (!/^\d+$/.test(size) || !/^[0-9a-f]{64}$/.test(hash)) throw new Error('the manifest is malformed');
      return { path: safePath(path), size: Number(size), sha256: hash };
    });
}

export async function backup(store: Store, dir: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  mkdirSync(dir, { recursive: true });
  for (const path of await listAll(store, '', (item) => !isVideo(item))) {
    const bytes = await download(store, path);
    const file = join(dir, 'files', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    entries.push({ path, size: bytes.byteLength, sha256: sha256(bytes) });
  }
  writeFileSync(
    join(dir, 'manifest.tsv'),
    entries.map((e) => `${e.path}\t${String(e.size)}\t${e.sha256}\n`).join(''),
  );
  return entries;
}

/**
 * Uploads the backup's files. Run it after the database restore: that brings back Storage's row for
 * each file (storage.objects) but not its bytes, so a listed file that won't download is uploaded over
 * its row. A file that downloads with different bytes is refused.
 */
export async function restore(
  store: Store,
  dir: string,
  mimeOf: (path: string) => string = mime,
): Promise<{ uploaded: number; refilled: number; present: number }> {
  const entries = parseManifest(readFileSync(join(dir, 'manifest.tsv'), 'utf8'));
  const read = (e: Entry) => {
    const bytes = new Uint8Array(readFileSync(join(dir, 'files', e.path)));
    if (bytes.byteLength !== e.size || sha256(bytes) !== e.sha256)
      throw new Error('a file differs from the manifest');
    return bytes;
  };
  // Every file checked before anything is uploaded, one at a time (the bucket can be large).
  for (const e of entries) read(e);
  const listed = new Set(await listAll(store));
  const counts = { uploaded: 0, refilled: 0, present: 0 };
  for (const e of entries) {
    let upsert = false;
    if (listed.has(e.path)) {
      const held = await fetchFile(store, e.path);
      if (held) {
        if (sha256(held) !== e.sha256) throw new Error('the target holds a different file');
        counts.present++;
        continue;
      }
      upsert = true;
    }
    const res = await store.fetch(objectUrl(store, e.path), {
      method: 'POST',
      headers: headers(store, { 'content-type': mimeOf(e.path), 'x-upsert': String(upsert) }),
      body: read(e),
    });
    if (!res.ok) throw new Error(`an upload failed (HTTP ${String(res.status)})`);
    if (upsert) counts.refilled++;
    else counts.uploaded++;
  }
  return counts;
}

/**
 * A backed-up file's type: audio/mp4 (.m4a) or audio/webm (.webm), the voice notes' (video notes,
 * .mp4 or video WebM, are left out of backups).
 */
export function mime(path: string): string {
  if (path.endsWith('.m4a')) return 'audio/mp4';
  if (path.endsWith('.webm')) return 'audio/webm';
  throw new Error('the backup holds a file of a type the bucket refuses');
}

async function main(): Promise<void> {
  const [mode, dir] = process.argv.slice(2);
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if ((mode !== 'backup' && mode !== 'restore') || !dir)
    throw new Error('usage: voice-notes.ts backup|restore <dir>');
  if (!url || !key) throw new Error('set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  const store: Store = { url, key, fetch };
  if (mode === 'backup') {
    const entries = await backup(store, dir);
    console.log(`backed up ${String(entries.length)} voice notes`);
  } else {
    const r = await restore(store, dir);
    console.log(
      `restored ${String(r.uploaded + r.refilled)} voice notes (${String(r.refilled)} over restored rows, ${String(r.present)} already there)`,
    );
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'failed');
    process.exit(1);
  });
}
