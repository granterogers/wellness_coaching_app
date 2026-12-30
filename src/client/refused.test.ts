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
const {
  loggingClosed,
  noteHealthConsent,
  noteRefused,
  resetRefused,
  takeRefused,
  takeEveryRefused,
  useLoggingClosed,
  useRefused,
  useEveryRefused,
  REFUSED_COPY,
  REFUSAL_TTL_MS,
} = await import('./refused');
const { queryClient } = await import('@/app/queryClient');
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
    const now = Date.now();
    noteRefused({ write: tick('a'), reason: 'programme-changed', at: now }, 'u1');
    noteRefused({ write: reflection, reason: 'logging-closed', at: now + 1 }, 'u1');
    noteRefused(
      {
        write: { kind: 'feedback', id: 'f', itemId: 'i1', day, mood: 4, note: null },
        reason: 'other',
        at: now + 2,
      },
      'u1',
    );
    expect(takeRefused(['tick', 'feedback'], now + 3)?.reason).toBe('programme-changed');
    expect(takeRefused(['tick', 'feedback'], now + 3)).toBeNull();
    noteRefused({ write: tick('b'), reason: 'other', at: now + 4 }, 'u1');
    expect(takeRefused(['tick'], now + 5)?.reason).toBe('other');
    expect(takeRefused(['reflection'], now + 5)?.write).toBe(reflection);
  });

  it('lets a refusal nobody showed in time go, rather than show it later without context', () => {
    const at = Date.now();
    noteRefused({ write: rest, reason: 'rest-allowance', at }, 'u1');
    noteRefused({ write: tick('a'), reason: 'other', at }, 'u1');
    expect(takeRefused(['tick'], at + REFUSAL_TTL_MS - 1)?.reason).toBe('other');
    expect(takeRefused(['rest'], at + REFUSAL_TTL_MS)).toBeNull();
  });

  it("forgets another account's refusals", () => {
    noteRefused({ write: rest, reason: 'logging-closed', at: Date.now() }, 'u1');
    signIn('u2');
    expect(takeRefused(['rest'])).toBeNull();
    const { result } = renderHook(() => useLoggingClosed());
    expect(result.current).toBeNull();
  });

  it('calls a screen with a refusal waiting when it opens, then with each new one', () => {
    noteRefused({ write: rest, reason: 'rest-allowance', at: Date.now() }, 'u1');
    const seen: string[] = [];
    const kinds = ['rest', 'tick'] as const;
    const { unmount } = renderHook(() => {
      useRefused(kinds, (r) => seen.push(r.reason));
    });
    expect(seen).toEqual(['rest-allowance']);
    act(() => {
      noteRefused({ write: tick('a'), reason: 'logging-closed', at: Date.now() }, 'u1');
      noteRefused({ write: reflection, reason: 'other', at: Date.now() }, 'u1'); // not this screen's
    });
    expect(seen).toEqual(['rest-allowance', 'logging-closed']);
    unmount();
    noteRefused({ write: tick('b'), reason: 'other', at: Date.now() }, 'u1');
    expect(seen).toHaveLength(2);
    expect(takeRefused(['reflection'])?.reason).toBe('other');
  });

  it('says why logging is closed: a withdrawn consent, else a refusal', () => {
    expect(loggingClosed(undefined, null)).toBeNull();
    expect(loggingClosed(health(true, '2026-12-01T10:00:00Z'), null)).toBeNull();
    expect(loggingClosed(health(false, '2026-12-01T10:00:00Z'), null)).toBe('consent');
    expect(loggingClosed(health(false, '2026-12-01T10:00:00Z'), 5)).toBe('consent');
    expect(loggingClosed(undefined, 5)).toBe('refused');
    expect(loggingClosed(health(true, '2026-12-01T10:00:00Z'), 5)).toBe('refused');
  });

  it('turns closed for the screen when a refusal says so', () => {
    me = { consents: [health(true, '2026-12-01T10:00:00Z')] };
    const { result } = renderHook(() => useLoggingClosed());
    expect(result.current).toBeNull();
    act(() => {
      noteRefused({ write: rest, reason: 'rest-allowance', at: Date.now() }, 'u1');
    });
    expect(result.current).toBeNull();
    act(() => {
      noteRefused({ write: reflection, reason: 'logging-closed', at: Date.now() }, 'u1');
    });
    expect(result.current).toBe('refused');
  });

  it("reopens when the health-data consent is given again after a withdrawal, as Me's data shows", async () => {
    me = { consents: [health(true, '2026-12-01T10:00:00Z')] };
    const { result } = renderHook(() => useLoggingClosed());
    const key = ['client', 'u1', 'me'];
    const meData = (granted: boolean) => ({ consents: [health(granted, '2026-12-01T10:00:00Z')] });
    await act(async () => {
      queryClient.setQueryData(key, meData(true));
      noteRefused({ write: reflection, reason: 'logging-closed', at: Date.now() }, 'u1');
      await Promise.resolve();
    });
    // Still granted, as it was: the refusal stands (coaching may have ended).
    await act(async () => {
      queryClient.setQueryData(key, meData(true));
      await Promise.resolve();
    });
    expect(result.current).toBe('refused');
    await act(async () => {
      queryClient.setQueryData(key, meData(false));
      queryClient.setQueryData(key, meData(true));
      await Promise.resolve();
    });
    expect(result.current).toBeNull();
    // Another account's data, or a consent of unknown state, changes nothing.
    await act(async () => {
      noteRefused({ write: reflection, reason: 'logging-closed', at: Date.now() }, 'u1');
      queryClient.setQueryData(['client', 'u2', 'me'], meData(false));
      queryClient.setQueryData(['client', 'u1', 'today'], meData(true));
      noteHealthConsent(undefined, 'u1');
      noteHealthConsent(true, 'u1');
      await Promise.resolve();
    });
    expect(result.current).toBe('refused');
    queryClient.clear();
  });

  it('reopens when the health-data consent is given for the first time after a refusal', async () => {
    const { result } = renderHook(() => useLoggingClosed());
    const key = ['client', 'u1', 'me'];
    await act(async () => {
      // Loaded, with the consent never answered (onboarding's "Later").
      queryClient.setQueryData(key, { consents: [] });
      noteRefused({ write: rest, reason: 'logging-closed', at: Date.now() }, 'u1');
      await Promise.resolve();
    });
    expect(result.current).toBe('refused');
    await act(async () => {
      queryClient.setQueryData(key, { consents: [health(true, '2026-12-23T10:00:00Z')] });
      await Promise.resolve();
    });
    expect(result.current).toBeNull();
    queryClient.clear();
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

describe('refused messages (DECISIONS 2026-12-30)', () => {
  const message = (id: string, body: string): QueuedWrite => ({
    kind: 'message',
    id,
    coachId: 'coach-1',
    body,
    sentAt: '2026-12-30T10:00:00Z',
  });

  it('takes every one, oldest first, and leaves other kinds waiting', () => {
    signIn('u1');
    noteRefused({ write: message('m1', 'First'), reason: 'logging-closed', at: 1_000 }, 'u1');
    noteRefused({ write: rest, reason: 'other', at: 1_500 }, 'u1');
    noteRefused({ write: message('m2', 'Second'), reason: 'logging-closed', at: 2_000 }, 'u1');
    expect(takeEveryRefused(['message'], 3_000).map((r) => r.write.id)).toEqual(['m1', 'm2']);
    expect(takeEveryRefused(['message'], 3_000)).toEqual([]);
    expect(takeRefused(['rest'], 3_000)?.write.id).toBe('r');
  });

  it('keeps a message’s words past the time other refusals wait, for this page load', () => {
    signIn('u1');
    noteRefused({ write: message('m1', 'Kept'), reason: 'logging-closed', at: 0 }, 'u1');
    noteRefused({ write: rest, reason: 'other', at: 0 }, 'u1');
    const later = REFUSAL_TTL_MS * 10;
    expect(takeRefused(['rest'], later)).toBeNull();
    expect(takeEveryRefused(['message'], later).map((r) => r.write.id)).toEqual(['m1']);
  });

  it('hands a screen every refusal at once: those waiting, then each as it comes', () => {
    signIn('u1');
    noteRefused({ write: message('m1', 'One'), reason: 'logging-closed', at: Date.now() }, 'u1');
    noteRefused({ write: message('m2', 'Two'), reason: 'logging-closed', at: Date.now() }, 'u1');
    const seen: string[][] = [];
    const kinds = ['message'] as const;
    renderHook(() => {
      useEveryRefused(kinds, (list) => {
        seen.push(list.map((r) => r.write.id));
      });
    });
    expect(seen).toEqual([['m1', 'm2']]);
    act(() => {
      noteRefused({ write: message('m3', 'Three'), reason: 'logging-closed', at: Date.now() }, 'u1');
    });
    expect(seen).toEqual([['m1', 'm2'], ['m3']]);
  });
});
