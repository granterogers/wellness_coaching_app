import { FunctionsHttpError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ functions: { invoke } }),
}));

const { VIDEO_CACHE, VIDEO_KEEP_BYTES, forgetDemoVideo, forgetVideosInMemory, loadDemoVideo, videoLimits } =
  await import('./demoVideo');
const recordings = await import('./recording');

const BASE = 'https://project.example.test';
const signed = (path: string, bucket = 'practice-video') =>
  `/storage/v1/object/sign/${bucket}/${path}?token=t`;
const ok = (path: string) => ({ data: { path: signed(path), expires_in: 600 }, error: null });

class FakeCache {
  entries = new Map<string, { body: Blob; headers: Headers }>();
  /** The browser's own room, in bytes. */
  quota = Number.POSITIVE_INFINITY;
  put = vi.fn(async (key: string, res: Response) => {
    const body = await res.blob();
    const others = [...this.entries].filter(([k]) => k !== key).reduce((n, [, e]) => n + e.body.size, 0);
    if (others + body.size > this.quota) throw new DOMException('full', 'QuotaExceededError');
    this.entries.delete(key);
    this.entries.set(key, { body, headers: res.headers });
  });
  match = vi.fn((key: string | Request) => {
    const hit = this.entries.get(typeof key === 'string' ? key : key.url);
    return Promise.resolve(hit ? new Response(hit.body, { headers: hit.headers }) : undefined);
  });
  keys = vi.fn(() => Promise.resolve([...this.entries.keys()].map((k) => new Request(k))));
  delete = vi.fn((key: Request | string) =>
    Promise.resolve(this.entries.delete(typeof key === 'string' ? key : key.url)),
  );
}

const stores = new Map<string, FakeCache>();
const open = vi.fn((name: string) => {
  let c = stores.get(name);
  if (!c) stores.set(name, (c = new FakeCache()));
  return Promise.resolve(c);
});
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const mp4 = (bytes: number) =>
  new Response(new Uint8Array(bytes), { headers: { 'content-type': 'video/mp4' } });
let online = true;

beforeEach(() => {
  vi.clearAllMocks();
  stores.clear();
  vi.stubGlobal('caches', { open });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_SUPABASE_URL', BASE);
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:${String(++n)}`);
  fetchMock.mockImplementation(() => Promise.resolve(mp4(10)));
  videoLimits.keepBytes = VIDEO_KEEP_BYTES;
  forgetVideosInMemory();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('loadDemoVideo', () => {
  it('says how far the download has come, as its parts arrive', async () => {
    invoke.mockResolvedValue(ok('c/v.mp4'));
    const parts = [new Uint8Array(30), new Uint8Array(70)];
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              for (const p of parts) c.enqueue(p);
              c.close();
            },
          }),
          { headers: { 'content-type': 'video/mp4', 'content-length': '100' } },
        ),
      ),
    );
    const shares: number[] = [];
    expect(await loadDemoVideo('p1', 'c/v.mp4', (s) => shares.push(s))).toEqual({
      kind: 'ready',
      url: 'blob:1',
    });
    expect(shares).toEqual([0.3, 1]);
    const kept = stores.get(VIDEO_CACHE)?.entries.values().next().value;
    expect(kept?.body.size).toBe(100);
    expect(kept?.body.type).toBe('video/mp4');
  });

  it('with no length to go by, downloads it whole and says nothing of how far', async () => {
    invoke.mockResolvedValue(ok('c/v.mp4'));
    const shares: number[] = [];
    expect(await loadDemoVideo('p1', 'c/v.mp4', (s) => shares.push(s))).toEqual({
      kind: 'ready',
      url: 'blob:1',
    });
    expect(shares).toEqual([]);
  });

  it('asks for the video, downloads it once and keeps it apart from the recordings', async () => {
    invoke.mockResolvedValue(ok('c/v.mp4'));
    expect(await loadDemoVideo('p1', 'c/v.mp4')).toEqual({ kind: 'ready', url: 'blob:1' });
    expect(invoke).toHaveBeenCalledWith('practice-audio-url', {
      body: { practice_id: 'p1', kind: 'video' },
      timeout: 15_000,
    });
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}${signed('c/v.mp4')}`, expect.anything());
    expect(open).toHaveBeenCalledWith(VIDEO_CACHE);
    expect(VIDEO_CACHE).not.toBe(recordings.CACHE);
    expect([...(stores.get(VIDEO_CACHE)?.entries.keys() ?? [])]).toEqual([
      new URL('/__practice-video/c/v.mp4', location.origin).toString(),
    ]);
    // Watched again: from this device, no call and no download.
    expect(await loadDemoVideo('p1', 'c/v.mp4')).toEqual({ kind: 'ready', url: 'blob:2' });
    expect(invoke).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('plays a kept video offline; one not kept needs a connection', async () => {
    invoke.mockResolvedValue(ok('c/v.mp4'));
    await loadDemoVideo('p1', 'c/v.mp4');
    online = false;
    expect(await loadDemoVideo('p1', 'c/v.mp4')).toMatchObject({ kind: 'ready' });
    expect(await loadDemoVideo('p2', 'c/w.mp4')).toEqual({ kind: 'offline' });
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('keeps only video, from its own bucket, and forgets one that won’t play', async () => {
    invoke.mockResolvedValueOnce({ data: { path: signed('c/a.mp3', 'practice-audio') }, error: null });
    expect(await loadDemoVideo('p1', 'c/v.mp4')).toEqual({ kind: 'failed' });
    invoke.mockResolvedValue(ok('c/v.mp4'));
    fetchMock.mockResolvedValueOnce(
      new Response(new Uint8Array(4), { headers: { 'content-type': 'audio/mpeg' } }),
    );
    expect(await loadDemoVideo('p1', 'c/v.mp4')).toEqual({ kind: 'failed' });
    expect(stores.get(VIDEO_CACHE)?.entries.size ?? 0).toBe(0);
    await loadDemoVideo('p1', 'c/v.mp4');
    expect(stores.get(VIDEO_CACHE)?.entries.size).toBe(1);
    await forgetDemoVideo('c/v.mp4');
    expect(stores.get(VIDEO_CACHE)?.entries.size).toBe(0);
  });

  it('keeps up to its own budget, the oldest going first', async () => {
    videoLimits.keepBytes = 25;
    for (const name of ['a', 'b', 'c']) {
      invoke.mockResolvedValueOnce(ok(`c/${name}.mp4`));
      await loadDemoVideo(name, `c/${name}.mp4`);
    }
    expect([...(stores.get(VIDEO_CACHE)?.entries.keys() ?? [])].map((k) => k.slice(-5))).toEqual([
      'b.mp4',
      'c.mp4',
    ]);
  });

  it('lets the one played longest ago go first: watching one again keeps it', async () => {
    videoLimits.keepBytes = 25;
    for (const name of ['a', 'b']) {
      invoke.mockResolvedValueOnce(ok(`c/${name}.mp4`));
      await loadDemoVideo(name, `c/${name}.mp4`);
    }
    // a, watched again from the device, is now the one played last.
    expect(await loadDemoVideo('a', 'c/a.mp4')).toMatchObject({ kind: 'ready' });
    invoke.mockResolvedValueOnce(ok('c/c.mp4'));
    await loadDemoVideo('c', 'c/c.mp4');
    expect([...(stores.get(VIDEO_CACHE)?.entries.keys() ?? [])].map((k) => k.slice(-5))).toEqual([
      'a.mp4',
      'c.mp4',
    ]);
  });

  it('out of the browser’s room, lets go of only what the new one needs, or nothing', async () => {
    const cache = await open(VIDEO_CACHE);
    for (const name of ['a', 'b']) {
      invoke.mockResolvedValueOnce(ok(`c/${name}.mp4`));
      await loadDemoVideo(name, `c/${name}.mp4`);
    }
    // The browser says 5 bytes are left. 30 more wouldn't fit even with both gone: both stay, and
    // it still plays from the download.
    cache.quota = 25;
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator) as Navigator, {
        storage: { estimate: () => Promise.resolve({ quota: 100, usage: 95 }) },
      }),
    );
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
    fetchMock.mockImplementationOnce(() => Promise.resolve(mp4(30)));
    invoke.mockResolvedValueOnce(ok('c/c.mp4'));
    expect(await loadDemoVideo('c', 'c/c.mp4')).toMatchObject({ kind: 'ready' });
    expect([...cache.entries.keys()].map((k) => k.slice(-5))).toEqual(['a.mp4', 'b.mp4']);
    // 12 needs 7 more than is left: only a goes.
    cache.quota = 22;
    fetchMock.mockImplementationOnce(() => Promise.resolve(mp4(12)));
    invoke.mockResolvedValueOnce(ok('c/d.mp4'));
    expect(await loadDemoVideo('d', 'c/d.mp4')).toMatchObject({ kind: 'ready' });
    expect([...cache.entries.keys()].map((k) => k.slice(-5))).toEqual(['b.mp4', 'd.mp4']);
  });

  it('says there is none when the practice has no video, or isn’t this person’s', async () => {
    invoke.mockResolvedValueOnce({
      data: null,
      error: new FunctionsHttpError(new Response('{}', { status: 404 })),
    });
    expect(await loadDemoVideo('p1', 'c/v.mp4')).toEqual({ kind: 'none' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
