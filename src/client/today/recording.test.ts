import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ functions: { invoke } }),
}));

const { CACHE, DOWNLOAD_TIMEOUT_MS, forgetInMemory, forgetRecording, KEEP_BYTES, limits, loadRecording } =
  await import('./recording');

const BASE = 'https://project.example.test';
const signed = (path: string) => `/storage/v1/object/sign/practice-audio/${path}?token=t`;
const ok = (path: string) => ({ data: { path: signed(path), expires_in: 600 }, error: null });
const httpError = (status: number) => ({
  data: null,
  error: new FunctionsHttpError(new Response('{}', { status })),
});

/** Cache Storage as far as the module uses it: keys in the order they were put. */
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

let cache: FakeCache;
const open = vi.fn(() => Promise.resolve(cache));
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
// Node's own Response and Blob (jsdom's Blob can't be a Response body).
const audio = (bytes: number) =>
  new Response(new Uint8Array(bytes), { headers: { 'content-type': 'audio/mpeg' } });
let online = true;

beforeEach(() => {
  vi.clearAllMocks();
  cache = new FakeCache();
  vi.stubGlobal('caches', { open });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_SUPABASE_URL', `${BASE}/`);
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:${String(++n)}`);
  fetchMock.mockImplementation(() => Promise.resolve(audio(10)));
  limits.keepBytes = KEEP_BYTES;
  forgetInMemory();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('loadRecording', () => {
  it('downloads a recording once, then plays it from this device', async () => {
    invoke.mockResolvedValue(ok('c/a.mp3'));
    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'ready', url: 'blob:1' });
    expect(invoke).toHaveBeenCalledWith('practice-audio-url', {
      body: { practice_id: 'p1' },
      timeout: 15_000,
    });
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}${signed('c/a.mp3')}`, expect.anything());
    expect(open).toHaveBeenCalledWith(CACHE);

    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'ready', url: 'blob:2' });
    expect(invoke).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
    // A play never rewrites what is kept.
    expect(cache.put).toHaveBeenCalledOnce();
  });

  it('plays a kept recording with no connection; says so when it has none kept', async () => {
    invoke.mockResolvedValue(ok('c/a.mp3'));
    await loadRecording('p1', 'c/a.mp3');
    online = false;
    expect(await loadRecording('p1', 'c/a.mp3')).toMatchObject({ kind: 'ready' });
    expect(await loadRecording('p2', 'c/b.mp3')).toEqual({ kind: 'offline' });
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('keeps it under the file the link names, when the coach has replaced it since', async () => {
    invoke.mockResolvedValue(ok('c/new.mp3'));
    await loadRecording('p1', 'c/old.mp3');
    expect(await loadRecording('p1', 'c/new.mp3')).toMatchObject({ kind: 'ready' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('keeps up to its budget, letting the oldest go first, never the one just kept', async () => {
    limits.keepBytes = 25;
    fetchMock.mockImplementation(() => Promise.resolve(audio(10)));
    for (const name of ['a', 'b', 'c']) {
      invoke.mockResolvedValueOnce(ok(`c/${name}.mp3`));
      await loadRecording(name, `c/${name}.mp3`);
    }
    expect([...cache.entries.keys()].map((k) => k.slice(-5))).toEqual(['b.mp3', 'c.mp3']);
    // One bigger than the whole budget is still kept, alone.
    fetchMock.mockImplementationOnce(() => Promise.resolve(audio(40)));
    invoke.mockResolvedValueOnce(ok('c/d.mp3'));
    await loadRecording('d', 'c/d.mp3');
    expect([...cache.entries.keys()].map((k) => k.slice(-5))).toEqual(['d.mp3']);
  });

  it('makes room when the browser is fuller than the budget: the oldest go, the newest is kept', async () => {
    cache.quota = 25;
    for (const name of ['a', 'b', 'c']) {
      invoke.mockResolvedValueOnce(ok(`c/${name}.mp3`));
      expect(await loadRecording(name, `c/${name}.mp3`)).toMatchObject({ kind: 'ready' });
    }
    expect([...cache.entries.keys()].map((k) => k.slice(-5))).toEqual(['b.mp3', 'c.mp3']);
  });

  it('still plays one too big to keep at all', async () => {
    cache.quota = 5;
    invoke.mockResolvedValueOnce(ok('c/a.mp3'));
    expect(await loadRecording('a', 'c/a.mp3')).toMatchObject({ kind: 'ready' });
    expect(cache.entries.size).toBe(0);
  });

  it('downloads once when a sheet is closed and opened again mid-download', async () => {
    invoke.mockResolvedValue(ok('c/a.mp3'));
    const [first, second] = await Promise.all([loadRecording('a', 'c/a.mp3'), loadRecording('a', 'c/a.mp3')]);
    expect(first).toMatchObject({ kind: 'ready' });
    expect(second).toMatchObject({ kind: 'ready' });
    expect(invoke).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('needs no download when the file the link names is kept already', async () => {
    invoke.mockResolvedValue(ok('c/new.mp3'));
    await loadRecording('p1', 'c/new.mp3');
    await loadRecording('p1', 'c/old.mp3'); // this device's guide is out of date
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('keeps only audio, and forgets a kept one that won’t play', async () => {
    invoke.mockResolvedValue(ok('c/a.mp3'));
    fetchMock.mockResolvedValueOnce(new Response('<html>', { headers: { 'content-type': 'text/html' } }));
    expect(await loadRecording('a', 'c/a.mp3')).toEqual({ kind: 'failed' });
    expect(cache.entries.size).toBe(0);
    await loadRecording('a', 'c/a.mp3');
    expect(cache.entries.size).toBe(1);
    await forgetRecording('c/a.mp3');
    expect(cache.entries.size).toBe(0);
  });

  it('keeps recordings in memory where Cache Storage is missing', async () => {
    vi.stubGlobal('caches', undefined);
    limits.keepBytes = 15;
    invoke.mockResolvedValue(ok('c/a.mp3'));
    await loadRecording('a', 'c/a.mp3');
    await loadRecording('a', 'c/a.mp3');
    expect(fetchMock).toHaveBeenCalledOnce();
    invoke.mockResolvedValue(ok('c/b.mp3'));
    await loadRecording('b', 'c/b.mp3');
    invoke.mockResolvedValue(ok('c/a.mp3'));
    await loadRecording('a', 'c/a.mp3'); // let go to make room for b
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('gives up on a stalled download after a while', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    invoke.mockResolvedValue(ok('c/a.mp3'));
    await loadRecording('a', 'c/a.mp3');
    expect(timeout).toHaveBeenCalledWith(DOWNLOAD_TIMEOUT_MS);
    fetchMock.mockRejectedValueOnce(new DOMException('slow', 'TimeoutError'));
    invoke.mockResolvedValue(ok('c/b.mp3'));
    expect(await loadRecording('b', 'c/b.mp3')).toEqual({ kind: 'failed' });
  });

  it('says there is none to hear when the function says not found or not allowed', async () => {
    invoke.mockResolvedValueOnce(httpError(404)).mockResolvedValueOnce(httpError(403));
    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'none' });
    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'none' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says it failed on any other answer, a link not of this bucket, or a failed download', async () => {
    invoke.mockResolvedValueOnce(httpError(500));
    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'failed' });
    invoke.mockResolvedValueOnce({
      data: { path: '/storage/v1/object/sign/voice-notes/x.m4a?t' },
      error: null,
    });
    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'failed' });
    invoke.mockResolvedValueOnce({
      data: { path: '/storage/v1/object/sign/practice-audio/c/a.mp3' },
      error: null,
    });
    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'failed' });
    invoke.mockResolvedValueOnce(ok('c/a.mp3'));
    fetchMock.mockResolvedValueOnce(new Response('', { status: 400 }));
    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'failed' });
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('says offline when the connection drops on the way', async () => {
    invoke.mockImplementationOnce(() => {
      online = false;
      return Promise.resolve({ data: null, error: new FunctionsFetchError(new TypeError('offline')) });
    });
    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'offline' });
    online = true;
    invoke.mockResolvedValueOnce(ok('c/a.mp3'));
    fetchMock.mockImplementationOnce(() => {
      online = false;
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    expect(await loadRecording('p1', 'c/a.mp3')).toEqual({ kind: 'offline' });
  });
});
