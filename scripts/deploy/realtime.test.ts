import { describe, expect, it, vi } from 'vitest';
import { makeRealtimePrivate, report, type Fetch } from './realtime';

const REF = 'abcdefghijklmnopqrst';
const answer = (status: number, body: unknown = {}) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

describe('Realtime: private channels only', () => {
  it('leaves it alone when already on', async () => {
    const fetch = vi.fn<Fetch>(() => answer(200, { private_only: true }));
    expect(await makeRealtimePrivate(REF, 't', fetch)).toEqual({ kind: 'already' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('turns it on when off or unset, with the token and nothing else', async () => {
    for (const now of [false, null, undefined]) {
      let patched = false;
      const fetch = vi.fn<Fetch>((_u, init) => {
        if (init?.method === 'PATCH') {
          patched = true;
          return answer(204);
        }
        return answer(200, { private_only: patched ? true : now });
      });
      expect(await makeRealtimePrivate(REF, 'secret', fetch)).toEqual({ kind: 'set' });
      const [url, init] = fetch.mock.calls[1] ?? [];
      expect(url).toBe(`https://api.supabase.com/v1/projects/${REF}/config/realtime`);
      expect(init?.method).toBe('PATCH');
      expect(JSON.parse(init?.body as string)).toEqual({ private_only: true });
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer secret');
    }
  });

  it('a token without the permission warns, and the deploy goes on', async () => {
    for (const [get, patch] of [
      [403, 0],
      [401, 0],
      [200, 403],
    ] as const) {
      const fetch = vi.fn<Fetch>((_u, init) =>
        init?.method === 'PATCH' ? answer(patch) : answer(get, { private_only: false }),
      );
      const outcome = await makeRealtimePrivate(REF, 't', fetch);
      expect(outcome.kind).toBe('no-permission');
      const { line, fail } = report(outcome);
      expect(fail).toBe(false);
      expect(line).toMatch(/^::warning::/);
      expect(line).toContain('Allow public access');
    }
  });

  it('anything else fails the deploy', async () => {
    const down = vi.fn<Fetch>(() => answer(500));
    expect(report(await makeRealtimePrivate(REF, 't', down)).fail).toBe(true);
    const refused = vi.fn<Fetch>((_u, init) => (init?.method === 'PATCH' ? answer(400) : answer(200, {})));
    expect(report(await makeRealtimePrivate(REF, 't', refused))).toEqual({
      line: '::error::Realtime settings could not be read or changed (HTTP 400).',
      fail: true,
    });
  });

  it('refuses something that is not a project ref, before any request', async () => {
    const fetch = vi.fn<Fetch>(() => answer(200));
    await expect(makeRealtimePrivate('https://evil.example', 't', fetch)).rejects.toThrow('project ref');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says what it did', () => {
    expect(report({ kind: 'already' })).toEqual({
      line: 'realtime: private channels only (already)',
      fail: false,
    });
    expect(report({ kind: 'set' }).line).toContain('set now');
  });

  it('an accepted change that did not take fails', async () => {
    const fetch = vi.fn<Fetch>((_u, init) =>
      init?.method === 'PATCH' ? answer(204) : answer(200, { private_only: false }),
    );
    expect(await makeRealtimePrivate(REF, 't', fetch)).toEqual({ kind: 'failed', status: 200 });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('an empty answer is read as not set, not a crash', async () => {
    const fetch = vi.fn<Fetch>((_u, init) => (init?.method === 'PATCH' ? answer(204) : answer(200, null)));
    expect((await makeRealtimePrivate(REF, 't', fetch)).kind).toBe('failed');
  });
});
