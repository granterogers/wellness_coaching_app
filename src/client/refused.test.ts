import 'fake-indexeddb/auto';
import { clear } from 'idb-keyval';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Consent } from '@/shared/consent';
import type { Answer, QueuedWrite } from '@/shared/queue';
import { asLocalDate } from '@/shared/time';

vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.reject(new Error('unused')),
}));
vi.mock('./me/data', () => ({ useMe: () => ({ data: me }) }));
let me: { consents: Consent[] } | undefined;

const { addWrite, replay, resetQueueCache } = await import('@/adapters/queue');
const { loggingClosed, noteRefused, resetRefused, takeRefused, useLoggingClosed, useRefused, REFUSED_COPY } =
  await import('./refused');
const en = (await import('@/i18n/locales/en.json')).default;
const es = (await import('@/i18n/locales/es.json')).default;

const day = asLocalDate('2026-12-22');
const rest: QueuedWrite = { kind: 'rest', id: 'r', day };
const reflection: QueuedWrite = {
  kind: 'reflection',
  id: 'w',
  day: asLocalDate('2026-12-21'),
  mood: 3,
  text: null,
};
const tick = (id: string): QueuedWrite => ({
  kind: 'tick',
  id,
  itemId: 'i1',
  day,
  tz: 'Europe/London',
  status: 'done',
  completedAt: '2026-12-22T08:00:00Z',
});
const signIn = (id: string) => {
  localStorage.setItem('grw-auth', JSON.stringify({ refresh_token: 'r', user: { id } }));
};
const health = (granted: boolean, granted_at: string | null): Consent => ({
  kind: 'health_data',
  granted,
  policy_version: '2026-12',
  granted_at,
  withdrawn_at: granted ? null : '2026-12-20T10:00:00Z',
});

beforeEach(async () => {
  await clear();
  localStorage.clear();
  resetQueueCache();
  resetRefused();
  signIn('u1');
  me = undefined;
});

describe('refused writes', () => {
  it('hears what the queue drops, with why, and leaves what it sends or keeps alone', async () => {
    const offline = () => Promise.resolve<Answer>({ status: 0 });
    await addWrite(rest, offline);
    await replay(offline);
    expect(takeRefused(['rest'])).toBeNull(); // offline: still waiting
    const used: Answer = { status: 400, code: '23514', message: 'the rest days for that week are used' };
    await replay(() => Promise.resolve(used));
    expect(takeRefused(['rest'])).toMatchObject({
      write: { id: 'r', kind: 'rest' },
      reason: 'rest-allowance',
    });
    expect(takeRefused(['rest'])).toBeNull(); // shown once
    const ok = () => Promise.resolve<Answer>({ status: 200 });
    await addWrite(tick('a'), ok);
    await replay(ok);
    expect(takeRefused(['tick'])).toBeNull(); // accepted
  });

  it('gives each screen only its own kinds, preferring a specific reason to a vague one', () => {
    noteRefused({ write: tick('a'), reason: 'programme-changed', at: 1 }, 'u1');
    noteRefused({ write: reflection, reason: 'logging-closed', at: 2 }, 'u1');
    noteRefused(
      {
        write: { kind: 'feedback', id: 'f', itemId: 'i1', day, mood: 4, note: null },
        reason: 'other',
        at: 3,
      },
      'u1',
    );
    expect(takeRefused(['tick', 'feedback'])?.reason).toBe('programme-changed');
    expect(takeRefused(['tick', 'feedback'])).toBeNull();
    noteRefused({ write: tick('b'), reason: 'other', at: 4 }, 'u1');
    expect(takeRefused(['tick'])?.reason).toBe('other');
    expect(takeRefused(['reflection'])?.write).toBe(reflection);
  });

  it("forgets another account's refusals", () => {
    noteRefused({ write: rest, reason: 'logging-closed', at: 1 }, 'u1');
    signIn('u2');
    expect(takeRefused(['rest'])).toBeNull();
    const { result } = renderHook(() => useLoggingClosed());
    expect(result.current).toBe(false);
  });

  it('calls a screen with a refusal waiting when it opens, then with each new one', () => {
    noteRefused({ write: rest, reason: 'rest-allowance', at: 1 }, 'u1');
    const seen: string[] = [];
    const kinds = ['rest', 'tick'] as const;
    const { unmount } = renderHook(() => {
      useRefused(kinds, (r) => seen.push(r.reason));
    });
    expect(seen).toEqual(['rest-allowance']);
    act(() => {
      noteRefused({ write: tick('a'), reason: 'logging-closed', at: 2 }, 'u1');
      noteRefused({ write: reflection, reason: 'other', at: 3 }, 'u1'); // not this screen's
    });
    expect(seen).toEqual(['rest-allowance', 'logging-closed']);
    unmount();
    noteRefused({ write: tick('b'), reason: 'other', at: 4 }, 'u1');
    expect(seen).toHaveLength(2);
    expect(takeRefused(['reflection'])?.reason).toBe('other');
  });

  it('knows logging is closed from a withdrawn consent, or a refusal since consent was last given', () => {
    expect(loggingClosed(undefined, null)).toBe(false);
    expect(loggingClosed(health(true, '2026-12-01T10:00:00Z'), null)).toBe(false);
    expect(loggingClosed(health(false, '2026-12-01T10:00:00Z'), null)).toBe(true);
    const refusedAt = Date.parse('2026-12-21T10:00:00Z');
    expect(loggingClosed(undefined, refusedAt)).toBe(true);
    expect(loggingClosed(health(true, '2026-12-01T10:00:00Z'), refusedAt)).toBe(true);
    expect(loggingClosed(health(true, null), refusedAt)).toBe(true);
    // Given again after the refusal: logging may be open again.
    expect(loggingClosed(health(true, '2026-12-22T10:00:00Z'), refusedAt)).toBe(false);
  });

  it('turns closed for the screen when a refusal says so', () => {
    me = { consents: [health(true, '2026-12-01T10:00:00Z')] };
    const { result } = renderHook(() => useLoggingClosed());
    expect(result.current).toBe(false);
    act(() => {
      noteRefused({ write: rest, reason: 'rest-allowance', at: Date.now() }, 'u1');
    });
    expect(result.current).toBe(false);
    act(() => {
      noteRefused({ write: reflection, reason: 'logging-closed', at: Date.now() }, 'u1');
    });
    expect(result.current).toBe(true);
  });

  it('has copy for every reason in both languages', () => {
    const lookup = (dict: unknown, key: string) =>
      key.split('.').reduce<unknown>((d, k) => (d as Record<string, unknown> | undefined)?.[k], dict);
    for (const key of Object.values(REFUSED_COPY)) {
      expect(typeof lookup(en, key)).toBe('string');
      expect(typeof lookup(es, key)).toBe('string');
    }
  });
});
