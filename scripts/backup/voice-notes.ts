/**
 * Backs up or restores the voice-notes bucket (brief §16: pg_dump doesn't include Storage files).
 *   pnpm tsx scripts/backup/voice-notes.ts backup <directory>
 *   pnpm tsx scripts/backup/voice-notes.ts restore <directory>
 * Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment (a GitHub secret in
 * backup.yml; never in the repo or the front end). backup writes every file under <directory>/files
 * with a manifest (path, size, SHA-256); restore checks the manifest, then uploads each file the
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

/** Every file in the bucket, walking folders (Storage lists one level at a time, in pages). */
export async function listAll(store: Store, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ;) {
    const res = await store.fetch(`${store.url}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: headers(store, { 'content-type': 'application/json' }),
      body: JSON.stringify({ prefix, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!res.ok) throw new Error(`listing the bucket failed (HTTP ${String(res.status)})`);
    const page = (await res.json()) as { name: string; id: string | null }[];
    for (const item of page) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      // Folders have no id; Storage's placeholder for an empty folder isn't a file of ours.
      if (item.id === null) out.push(...(await listAll(store, path)));
      else if (item.name !== '.emptyFolderPlaceholder') out.push(safePath(path));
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

async function download(store: Store, path: string): Promise<Uint8Array> {
  const res = await store.fetch(`${store.url}/storage/v1/object/${BUCKET}/${path}`, {
    headers: headers(store),
  });
  if (!res.ok) throw new Error(`a download failed (HTTP ${String(res.status)})`);
  return new Uint8Array(await res.arrayBuffer());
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
  for (const path of await listAll(store)) {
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

export async function restore(
  store: Store,
  dir: string,
  mimeOf: (path: string) => string = mime,
): Promise<{ uploaded: number; present: number }> {
  const entries = parseManifest(readFileSync(join(dir, 'manifest.tsv'), 'utf8'));
  const files = entries.map((e) => {
    const bytes = new Uint8Array(readFileSync(join(dir, 'files', e.path)));
    if (bytes.byteLength !== e.size || sha256(bytes) !== e.sha256)
      throw new Error('a file differs from the manifest');
    return { ...e, bytes };
  });
  const have = new Set(await listAll(store));
  let uploaded = 0;
  let present = 0;
  for (const f of files) {
    if (have.has(f.path)) {
      if (sha256(await download(store, f.path)) !== f.sha256)
        throw new Error('the target holds a different file');
      present++;
      continue;
    }
    const res = await store.fetch(`${store.url}/storage/v1/object/${BUCKET}/${f.path}`, {
      method: 'POST',
      headers: headers(store, { 'content-type': mimeOf(f.path), 'x-upsert': 'false' }),
      body: f.bytes,
    });
    if (!res.ok) throw new Error(`an upload failed (HTTP ${String(res.status)})`);
    uploaded++;
  }
  return { uploaded, present };
}

/** The bucket allows audio/mp4 (.m4a) and audio/webm (.webm) only (voice_notes' checks). */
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
    console.log(`restored ${String(r.uploaded)} voice notes (${String(r.present)} already there)`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'failed');
    process.exit(1);
  });
}
