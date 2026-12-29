import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Download = { data: Blob | null; error: { status?: number } | null };
const download = vi.fn<(path: string, options?: unknown, fetchOptions?: RequestInit) => Promise<Download>>();
const from = vi.fn<(bucket: string) => { download: typeof download }>(() => ({ download }));
let me: string | null = null;
vi.mock('./supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ storage: { from } }),
}));
vi.mock('./auth', () => ({ localUserId: () => me }));

const {
  CACHE,
  KEEP_URLS,
  forgetOwnPhoto,
  forgetOwnPhotosInMemory,
  forgetPhotosInMemory,
  loadPhoto,
  onPhotoDropped,
  PhotoUnavailable,
  rememberPhoto,
} = await import('./photos');

const ME = '11111111-1111-4111-8111-000000000102';
const OTHER = '11111111-1111-4111-8111-000000000103';
const path = (who: string, n = 1) => `${who}/a1b2c3d4-0001-4000-8000-00000000000${n}.jpg`;
// Node's own Blob, by way of its Response (jsdom's Blob can't be a Response body, which Cache
// Storage keeps).
const jpeg = (text = 'jpeg') => new Response(text, { headers: { 'content-type': 'image/jpeg' } }).blob();

/** A small in-memory Cache Storage. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const open = vi.fn((name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    return Promise.resolve({
      keys: () => Promise.resolve([...store.keys()].map((k) => new Request(k))),
      delete: (k: Request | string) => Promise.resolve(store.delete(typeof k === 'string' ? k : k.url)),
      put: (k: string, r: Response) => {
        store.set(k, r);
        return Promise.resolve();
      },
      match: (k: string) => Promise.resolve(store.get(k)?.clone()),
    });
  });
  vi.stubGlobal('caches', { open });
  return { stores, open };
}

let n = 0;
const revoke = vi.fn<(url: string) => void>();
beforeEach(() => {
  me = ME;
  n = 0;
  URL.createObjectURL = vi.fn(() => `blob:photo-${++n}`);
  URL.revokeObjectURL = revoke;
});
afterEach(() => {
  forgetPhotosInMemory();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('loadPhoto', () => {
  it('downloads from the profile-photos bucket with the reader’s session, once per path', async () => {
    fakeCaches();
    download.mockResolvedValue({ data: await jpeg(), error: null });
    const [a, b] = await Promise.all([loadPhoto(path(OTHER)), loadPhoto(path(OTHER))]);
    expect(a).toBe('blob:photo-1');
    expect(b).toBe('blob:photo-1');
    expect(await loadPhoto(path(OTHER))).toBe('blob:photo-1');
    expect(from).toHaveBeenCalledWith('profile-photos');
    expect(download).toHaveBeenCalledOnce();
    // Past the browser's HTTP cache, so someone else's photo never lands on the disk, and not forever.
    const fetchOptions = download.mock.calls[0]?.[2];
    expect(fetchOptions?.cache).toBe('no-store');
    expect(fetchOptions?.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps only the reader’s own photo on the device, and shows it from there', async () => {
    const { stores } = fakeCaches();
    download.mockResolvedValue({ data: await jpeg(), error: null });
    await loadPhoto(path(OTHER));
    expect(stores.get(CACHE)?.size ?? 0).toBe(0);
    await loadPhoto(path(ME));
    expect([...(stores.get(CACHE)?.keys() ?? [])]).toEqual([
      `http://localhost:3000/__profile-photo/${path(ME)}`,
    ]);
    // A new page: nothing in memory, so the device's copy shows without asking the server.
    forgetPhotosInMemory();
    download.mockClear();
    expect(await loadPhoto(path(ME))).toMatch(/^blob:/);
    expect(download).not.toHaveBeenCalled();
  });

  it('is null for a photo the server won’t show (gone, or not this reader’s)', async () => {
    fakeCaches();
    download.mockResolvedValue({ data: null, error: { status: 400 } });
    expect(await loadPhoto(path(OTHER))).toBeNull();
    // Not kept: asked again next time.
    expect(await loadPhoto(path(OTHER))).toBeNull();
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('is null for anything that isn’t a picture', async () => {
    fakeCaches();
    download.mockResolvedValue({ data: new Blob(['<html>'], { type: 'text/html' }), error: null });
    expect(await loadPhoto(path(OTHER))).toBeNull();
  });

  it('throws when the server can’t be reached, so it is tried again', async () => {
    fakeCaches();
    download.mockResolvedValue({ data: null, error: { status: 0 } });
    await expect(loadPhoto(path(OTHER))).rejects.toBeInstanceOf(PhotoUnavailable);
  });

  it('works where there is no Cache Storage, or it refuses', async () => {
    download.mockResolvedValue({ data: await jpeg(), error: null });
    expect(await loadPhoto(path(ME))).toBe('blob:photo-1');
    forgetPhotosInMemory();
    vi.stubGlobal('caches', { open: () => Promise.reject(new Error('no')) });
    expect(await loadPhoto(path(ME))).toBe('blob:photo-2');
  });

  it('lets go of the oldest object URLs past its limit', async () => {
    download.mockResolvedValue({ data: await jpeg(), error: null });
    for (let i = 0; i <= KEEP_URLS; i++)
      await loadPhoto(`${OTHER}/a1b2c3d4-0001-4000-8000-${String(i).padStart(12, '0')}.jpg`);
    expect(revoke).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith('blob:photo-1');
  });

  it('says which photo it let go of, so whoever holds the URL forgets it too', async () => {
    const heard = vi.fn<(p: string) => void>();
    const stop = onPhotoDropped(heard);
    download.mockResolvedValue({ data: await jpeg(), error: null });
    const first = `${OTHER}/a1b2c3d4-0001-4000-8000-${String(0).padStart(12, '0')}.jpg`;
    for (let i = 0; i <= KEEP_URLS; i++)
      await loadPhoto(`${OTHER}/a1b2c3d4-0001-4000-8000-${String(i).padStart(12, '0')}.jpg`);
    expect(heard).toHaveBeenCalledExactlyOnceWith(first);
    stop();
    forgetPhotosInMemory();
    for (let i = 0; i <= KEEP_URLS; i++)
      await loadPhoto(`${OTHER}/a1b2c3d4-0001-4000-8000-${String(i).padStart(12, '0')}.jpg`);
    expect(heard).toHaveBeenCalledOnce();
  });
});

describe('rememberPhoto and forgetOwnPhoto', () => {
  it('a photo just made shows at once, replaces the one kept, and goes when removed', async () => {
    const { stores } = fakeCaches();
    download.mockResolvedValue({ data: await jpeg(), error: null });
    await loadPhoto(path(ME, 1));
    expect(await rememberPhoto(path(ME, 2), await jpeg('new'))).toBe('blob:photo-2');
    expect(await loadPhoto(path(ME, 2))).toBe('blob:photo-2');
    expect(download).toHaveBeenCalledOnce();
    expect([...(stores.get(CACHE)?.keys() ?? [])]).toEqual([
      `http://localhost:3000/__profile-photo/${path(ME, 2)}`,
    ]);
    await forgetOwnPhoto();
    expect(stores.get(CACHE)?.size).toBe(0);
    // Nor in memory: both URLs were let go.
    expect(revoke.mock.calls.map((c) => c[0]).sort()).toEqual(['blob:photo-1', 'blob:photo-2']);
  });

  it('after a new photo, lets go of the person’s earlier ones in memory, never anyone else’s', async () => {
    fakeCaches();
    const heard = vi.fn<(p: string) => void>();
    const stop = onPhotoDropped(heard);
    await rememberPhoto(path(OTHER), await jpeg());
    await rememberPhoto(path(ME, 1), await jpeg());
    await rememberPhoto(path(ME, 2), await jpeg('new'));
    forgetOwnPhotosInMemory(path(ME, 2));
    expect(heard).toHaveBeenCalledExactlyOnceWith(path(ME, 1));
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:photo-2');
    stop();
  });

  it('never keeps someone else’s on the device, nor anything once signed out', async () => {
    const { stores } = fakeCaches();
    await rememberPhoto(path(OTHER), await jpeg());
    me = null;
    await rememberPhoto(path(ME), await jpeg());
    expect(stores.get(CACHE)?.size ?? 0).toBe(0);
    vi.unstubAllGlobals();
    await expect(forgetOwnPhoto()).resolves.toBeUndefined();
  });
});
