import 'fake-indexeddb/auto';
import { clear } from 'idb-keyval';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asLocalDate } from '@/shared/time';
import type { QueuedWrite } from '@/shared/queue';

/**
 * A token refresh on a connection that never answers (PROGRESS: offline queue). These run the real
 * supabase-js client the app builds (supabase.ts), with only the network faked, so auth-js's own
 * handling of an aborted refresh is what's tested: the replay round ends on time, the session
 * stays, and the next round sends the write.
 */
const URL_ = 'http://127.0.0.1:54321';
vi.stubEnv('VITE_SUPABASE_URL', URL_);
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');

const { AUTH_STORAGE_KEY, AUTH_TIMEOUT_MS, boundedFetch, supabase } = await import('./supabase');
const { SEND_TIMEOUT_MS, sendWrite } = await import('./sync');
const { replay, resetQueueCache, addWrite, waitingWrites } = await import('./queue');

const day = asLocalDate('2026-11-03');
const tick: QueuedWrite = {
  kind: 'tick',
  id: 'c1',
  itemId: 'i1',
  day,
  tz: 'Europe/London',
  status: 'done',
  completedAt: '2026-11-03T08:00:00Z',
};

/** The network: Auth's token endpoint hangs or answers; PostgREST answers what reaches it. */
const net = {
  token: 'hang' as 'hang' | 'answer',
  tokenCalls: 0,
  tokenAborted: 0,
  /** PostgREST requests that went out (not refused for an aborted signal), with their token. */
  rest: [] as string[],
};

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason as Error);
    signal.addEventListener('abort', () => {
      reject(signal.reason as Error);
    });
  });
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const signal = init?.signal ?? new AbortController().signal;
  if (url.includes('/auth/v1/token')) {
    net.tokenCalls++;
    if (net.token === 'hang')
      return aborted(signal).catch((e: unknown) => {
        net.tokenAborted++;
        throw e;
      });
    const now = Math.floor(Date.now() / 1000);
    return Promise.resolve(
      json({
        access_token: 'fresh-access',
        refresh_token: 'fresh-refresh',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: now + 3600,
        user: { id: 'u1', aud: 'authenticated', role: 'authenticated' },
      }),
    );
  }
  if (url.includes('/rest/v1/')) {
    if (signal.aborted) return Promise.reject(signal.reason as Error);
    const headers = new Headers(init?.headers);
    net.rest.push(headers.get('Authorization') ?? '');
    return Promise.resolve(json(null));
  }
  return Promise.reject(new TypeError('unexpected request'));
}

/** A session whose access token has run out, so the next request must refresh it first. */
function storeExpiredSession() {
  const now = Math.floor(Date.now() / 1000);
  localStorage.setItem(
    AUTH_STORAGE_KEY,
    JSON.stringify({
      access_token: 'old-access',
      refresh_token: 'old-refresh',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: now - 60,
      user: { id: 'u1', aud: 'authenticated', role: 'authenticated' },
    }),
  );
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.stubGlobal('fetch', fakeFetch);
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  await clear();
  resetQueueCache();
});
afterEach(() => {
  net.token = 'hang';
  net.tokenCalls = 0;
  net.tokenAborted = 0;
  net.rest = [];
});

describe('a token refresh that never answers', () => {
  it('ends the send at its limit, keeps the session, and the next round sends the write', async () => {
    storeExpiredSession();
    const sb = await supabase();
    const events: string[] = [];
    sb.auth.onAuthStateChange((event) => {
      events.push(event);
    });

    let answer: unknown;
    void sendWrite(tick, 'u1').then((a) => {
      answer = a;
    });
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS - 1);
    expect(answer).toBeUndefined(); // still waiting for the refresh
    expect(net.tokenCalls).toBeGreaterThan(0);
    expect(net.rest).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toEqual({ status: 0 }); // no answer: the queue tries again later

    // auth-js gives the refresh up within its 30 s tick (each try cut off by the Auth limit),
    // as a network failure: the session stays and nobody is signed out.
    await vi.advanceTimersByTimeAsync(2 * AUTH_TIMEOUT_MS + 1000);
    expect(net.tokenAborted).toBe(net.tokenCalls);
    expect(net.tokenAborted).toBeGreaterThan(0);
    expect(events).not.toContain('SIGNED_OUT');
    const kept = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? 'null') as {
      refresh_token?: string;
    } | null;
    expect(kept?.refresh_token).toBe('old-refresh');
    // The write never went out late, once its time was up.
    expect(net.rest).toEqual([]);

    // The connection answers again: the next round refreshes and sends.
    net.token = 'answer';
    await vi.advanceTimersByTimeAsync(60_000); // past auth-js's cooldown after a failed refresh
    expect(await sendWrite(tick, 'u1')).toEqual({ status: 200, code: null });
    expect(net.rest).toEqual(['Bearer fresh-access']);
    expect(events).not.toContain('SIGNED_OUT');
  });

  it("doesn't hold a replay round past the send limit; a later round sends", async () => {
    storeExpiredSession(); // the client from the test before, its session run out again
    await supabase();
    expect(await addWrite(tick, () => Promise.resolve({ status: 0 }))).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => {
      expect(waitingWrites().map((w) => w.id)).toEqual(['c1']);
    });
    // Let the replay addWrite started finish (it answered "no answer").
    await replay(() => Promise.resolve({ status: 0 }));

    // IndexedDB answers on the real clock, so wait for the send to begin before moving time on.
    const at: { began?: number; ended?: number } = {};
    let result: unknown;
    void replay((w, u) => {
      at.began = Date.now();
      return sendWrite(w, u);
    }).then((r) => {
      result = r;
      at.ended = Date.now();
    });
    await vi.waitFor(() => {
      expect(at.began).toBeDefined();
    });
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS);
    await vi.waitFor(() => {
      expect(result).toBe('later');
    });
    // The round ended at the send limit (give or take waitFor's own steps), not with the refresh.
    expect((at.ended ?? Number.NaN) - (at.began ?? Number.NaN)).toBeLessThan(SEND_TIMEOUT_MS + 1000);
    expect(net.rest).toEqual([]); // nothing reached PostgREST meanwhile
    expect(waitingWrites().map((w) => w.id)).toEqual(['c1']); // still saved on the device

    await vi.advanceTimersByTimeAsync(2 * AUTH_TIMEOUT_MS + 1000); // the refresh gives up
    net.token = 'answer';
    await vi.advanceTimersByTimeAsync(60_000);
    let second: unknown;
    void replay(sendWrite).then((r) => {
      second = r;
    });
    await vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(() => {
      expect(second).toBe('done');
    });
    expect(waitingWrites()).toEqual([]);
    expect(net.rest).toEqual(['Bearer fresh-access']);
  });
});

describe('boundedFetch', () => {
  it('cuts off a request to Auth after its limit, and leaves the others alone', async () => {
    const seen = new Map<string, AbortSignal | null | undefined>();
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      seen.set(String(input instanceof Request ? input.url : input), init?.signal);
      return init?.signal ? aborted(init.signal) : Promise.resolve(json(null));
    });
    try {
      let failed: unknown;
      void boundedFetch(`${URL_}/auth/v1/token?grant_type=refresh_token`, { method: 'POST' }).catch(
        (e: unknown) => {
          failed = e;
        },
      );
      await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT_MS - 1);
      expect(failed).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(failed).toBeInstanceOf(DOMException);
      expect((failed as DOMException).name).toBe('TimeoutError');

      // PostgREST and Storage keep the limits their callers set (none here).
      const rest = await boundedFetch(new URL(`${URL_}/rest/v1/rest_days`));
      expect(rest.status).toBe(200);
      expect(seen.has(`${URL_}/rest/v1/rest_days`)).toBe(true);
      expect(seen.get(`${URL_}/rest/v1/rest_days`)).toBeUndefined();

      // A caller's own abort still reaches an Auth request, whether before or during it.
      const mine = new AbortController();
      mine.abort(new Error('mine'));
      await expect(
        boundedFetch(new Request(`${URL_}/auth/v1/user`), { signal: mine.signal }),
      ).rejects.toThrow('mine');
      const later = new AbortController();
      const going = boundedFetch(`${URL_}/auth/v1/user`, { signal: later.signal });
      later.abort(new Error('later'));
      await expect(going).rejects.toThrow('later');
    } finally {
      vi.stubGlobal('fetch', fakeFetch);
    }
  });
  it('leaves sign-in, the authenticator, Storage and look-alike URLs as they came', async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal('fetch', (_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal);
      return Promise.resolve(json(null));
    });
    try {
      for (const path of [
        '/auth/v1/verify',
        '/auth/v1/otp',
        '/auth/v1/factors/f1/verify',
        '/storage/v1/object/voice-notes/a.webm',
        '/rest/v1/rpc/tick?next=/auth/v1/token',
      ]) {
        await boundedFetch(`${URL_}${path}`, { method: 'POST' });
      }
      expect(signals).toEqual([undefined, undefined, undefined, undefined, undefined]);
    } finally {
      vi.stubGlobal('fetch', fakeFetch);
    }
  });
});
