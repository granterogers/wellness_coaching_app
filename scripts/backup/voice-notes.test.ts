// @vitest-environment node
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backup, isVideo, listAll, mime, parseManifest, restore, safePath, type Store } from './voice-notes';

/**
 * A fake Storage API over an in-memory bucket, listing one level at a time in pages of `page`.
 * `rowsOnly` are listed (their storage.objects row exists) but have no bytes: Storage answers 500 to a
 * download, as local Storage does after a database restore, and 400 to an upload without upsert.
 */
function fakeStore(
  files: Map<string, Uint8Array>,
  page = 1000,
  rowsOnly = new Set<string>(),
  videos = new Set<string>(),
): Store & { calls: string[] } {
  const calls: string[] = [];
  const fetch = (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    calls.push(`${init?.method ?? 'GET'} ${u.pathname}`);
    const auth = new Headers(init?.headers).get('authorization');
    if (auth !== 'Bearer key') return Promise.resolve(new Response('no', { status: 401 }));
    if (u.pathname === '/storage/v1/object/list/voice-notes') {
      const { prefix, limit, offset } = JSON.parse(init?.body as string) as {
        prefix: string;
        limit: number;
        offset: number;
      };
      expect(limit).toBe(1000);
      const level = new Map<string, boolean>();
      for (const path of [...files.keys(), ...rowsOnly]) {
        if (prefix && !path.startsWith(`${prefix}/`)) continue;
        const rest = prefix ? path.slice(prefix.length + 1) : path;
        const [head = '', ...tail] = rest.split('/');
        level.set(head, tail.length > 0 || (level.get(head) ?? false));
      }
      const items = [...level.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, folder]) => ({
          name,
          id: folder ? null : `id-${name}`,
          metadata: folder
            ? null
            : { mimetype: videos.has(prefix ? `${prefix}/${name}` : name) ? 'video/webm' : 'audio/webm' },
        }));
      const size = Math.min(page, limit);
      return Promise.resolve(Response.json(items.slice(offset, offset + size)));
    }
    const raw = u.pathname.replace('/storage/v1/object/voice-notes/', '');
    // Each segment arrives encoded.
    expect(raw.split('/').every((seg) => seg === encodeURIComponent(decodeURIComponent(seg)))).toBe(true);
    const path = decodeURIComponent(raw);
    if ((init?.method ?? 'GET') === 'GET') {
      if (rowsOnly.has(path)) return Promise.resolve(new Response('', { status: 500 }));
      const bytes = files.get(path);
      return Promise.resolve(bytes ? new Response(bytes.slice().buffer) : new Response('', { status: 404 }));
    }
    if (init?.method === 'POST') {
      const upsert = new Headers(init.headers).get('x-upsert') === 'true';
      if ((files.has(path) || rowsOnly.has(path)) && !upsert) {
        return Promise.resolve(new Response('dup', { status: 400 }));
      }
      rowsOnly.delete(path);
      files.set(path, new Uint8Array(init.body as Uint8Array));
      return Promise.resolve(new Response('{}'));
    }
    return Promise.resolve(new Response('', { status: 405 }));
  };
  return { url: 'http://store', key: 'key', fetch, calls };
}

const A = '11111111-1111-4111-8111-000000000101';
const B = '11111111-1111-4111-8111-000000000102';
const bytes = (s: string) => new TextEncoder().encode(s);

describe('voice-note backups', () => {
  it('lists every file under every client folder, across pages', async () => {
    const files = new Map<string, Uint8Array>();
    for (let i = 0; i < 5; i++) files.set(`${A}/${String(i)}.webm`, bytes(`a${String(i)}`));
    files.set(`${B}/x.m4a`, bytes('b'));
    files.set(`${B}/.emptyFolderPlaceholder`, bytes(''));
    const store = fakeStore(files, 2);
    const got = await listAll(store);
    expect(got.sort()).toEqual([...files.keys()].filter((p) => !p.endsWith('Placeholder')).sort());
    // The root (one page, then an empty one); five files in pages of two (three, then an empty one); one file (one, then empty).
    expect(store.calls.filter((c) => c.startsWith('POST /storage/v1/object/list')).length).toBe(2 + 4 + 2);
  });

  it('refuses paths that could leave the backup directory', () => {
    expect(safePath(`${A}/x.webm`)).toBe(`${A}/x.webm`);
    for (const p of [
      'x.webm',
      `/${A}/x.webm`,
      `${A}/../x.webm`,
      `${A}//x.webm`,
      `${A}/./x.webm`,
      `${A}\\x.webm`,
    ]) {
      expect(() => safePath(p)).toThrow();
    }
  });

  it('backs up and restores byte for byte, and a second restore uploads nothing', async () => {
    const source = new Map([
      [`${A}/1.webm`, bytes('one')],
      [`${B}/2.m4a`, bytes('two\n\0')],
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'vn-'));
    const entries = await backup(fakeStore(source), dir);
    expect(entries.map((e) => e.size)).toEqual([3, 5]);
    expect(parseManifest(readFileSync(join(dir, 'manifest.tsv'), 'utf8'))).toEqual(entries);

    const target = new Map<string, Uint8Array>();
    expect(await restore(fakeStore(target), dir)).toEqual({ uploaded: 2, refilled: 0, present: 0 });
    const hex = (m: Map<string, Uint8Array>) =>
      [...m.entries()].map(([p, b]) => `${p} ${Buffer.from(b).toString('hex')}`).sort();
    expect(hex(target)).toEqual(hex(source));
    expect(await restore(fakeStore(target), dir)).toEqual({ uploaded: 0, refilled: 0, present: 2 });
  });

  it('refuses a file changed since the backup, and a target holding different bytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vn-'));
    await backup(fakeStore(new Map([[`${A}/1.webm`, bytes('one')]])), dir);
    await expect(restore(fakeStore(new Map([[`${A}/1.webm`, bytes('ONE')]])), dir)).rejects.toThrow(
      /different file/,
    );
    writeFileSync(join(dir, 'files', A, '1.webm'), 'two');
    await expect(restore(fakeStore(new Map()), dir)).rejects.toThrow(/differs from the manifest/);
  });

  it('fails loudly on a refused key, a malformed manifest or a type the bucket refuses', async () => {
    await expect(listAll({ ...fakeStore(new Map()), key: 'wrong' })).rejects.toThrow(/HTTP 401/);
    expect(() => parseManifest(`${A}/1.webm\t3\tnothex\n`)).toThrow(/malformed/);
    expect(() => parseManifest(`${A}/1.webm\tx\t${'0'.repeat(64)}\n`)).toThrow(/malformed/);
    expect(mime('a/b.m4a')).toBe('audio/mp4');
    expect(mime('a/b.webm')).toBe('audio/webm');
    expect(() => mime('a/b.mp3')).toThrow();
  });

  it('after a database restore, fills in files whose rows came back without their bytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vn-'));
    await backup(
      fakeStore(
        new Map([
          [`${A}/1.webm`, bytes('one')],
          [`${A}/2.m4a`, bytes('two')],
          [`${B}/3.webm`, bytes('three')],
        ]),
      ),
      dir,
    );
    // The database restore brought back the rows of 1 and 2; 3 is a file the database never had.
    const target = new Map<string, Uint8Array>();
    const rows = new Set([`${A}/1.webm`, `${A}/2.m4a`]);
    expect(await restore(fakeStore(target, 1000, rows), dir)).toEqual({
      uploaded: 1,
      refilled: 2,
      present: 0,
    });
    expect(rows.size).toBe(0);
    expect(Buffer.from(target.get(`${A}/1.webm`) ?? []).toString()).toBe('one');
    expect(await restore(fakeStore(target), dir)).toEqual({ uploaded: 0, refilled: 0, present: 3 });
  });

  it('backs up an empty bucket as an empty manifest, and restores it', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'vn-')), 'not-yet-made');
    expect(await backup(fakeStore(new Map()), dir)).toEqual([]);
    expect(readFileSync(join(dir, 'manifest.tsv'), 'utf8')).toBe('');
    expect(await restore(fakeStore(new Map()), dir)).toEqual({ uploaded: 0, refilled: 0, present: 0 });
  });

  it('encodes each path segment', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vn-'));
    const odd = `${A}/a b#c%.webm`;
    const store = fakeStore(new Map([[odd, bytes('x')]]));
    expect((await backup(store, dir)).map((e) => e.path)).toEqual([odd]);
    expect(store.calls).toContain(`GET /storage/v1/object/voice-notes/${A}/a%20b%23c%25.webm`);
  });

  it('treats a busy Storage as an error, never as a missing file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vn-'));
    await backup(fakeStore(new Map([[`${A}/1.webm`, bytes('one')]])), dir);
    const target = new Map([[`${A}/1.webm`, bytes('one')]]);
    const store = fakeStore(target);
    const busy: Store = {
      ...store,
      fetch: (url, init) =>
        (init?.method ?? 'GET') === 'GET' && !url.includes('/list/')
          ? Promise.resolve(new Response('', { status: 503 }))
          : store.fetch(url, init),
    };
    await expect(restore(busy, dir)).rejects.toThrow(/HTTP 503/);
    expect(store.calls.filter((c) => c.startsWith('POST /storage/v1/object/voice-notes/'))).toEqual([]);
  });

  it('leaves video notes out of the backup (they go after 30 days)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vn-'));
    const files = new Map([
      [`${A}/1.webm`, bytes('voice')],
      [`${A}/2.webm`, bytes('video')],
      [`${B}/3.mp4`, bytes('video too')],
    ]);
    const entries = await backup(
      fakeStore(files, 1000, new Set(), new Set([`${A}/2.webm`, `${B}/3.mp4`])),
      dir,
    );
    expect(entries.map((e) => e.path)).toEqual([`${A}/1.webm`]);
    expect(readFileSync(join(dir, 'manifest.tsv'), 'utf8')).not.toContain('2.webm');
    expect(isVideo({ name: 'x', id: 'i', metadata: { mimetype: 'video/mp4' } })).toBe(true);
    expect(isVideo({ name: 'x', id: 'i', metadata: { mimetype: 'audio/mp4' } })).toBe(false);
    expect(isVideo({ name: 'x', id: 'i', metadata: null })).toBe(false);
  });
});
