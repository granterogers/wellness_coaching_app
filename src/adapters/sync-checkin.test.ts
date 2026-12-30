import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { asLocalDate } from '@/shared/time';

// A weekly reflection with the coach's check-in answers (DECISIONS 2026-12-30).
vi.mock('./supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.reject(new Error('offline')),
}));
const { sendWrite } = await import('./sync');

type Reply = { data?: unknown; error: { code?: string; message?: string } | null; status: number };

/** A chainable stand-in for supabase-js: every builder call is recorded; awaiting gives `reply`. */
function fake(replies: Reply[]) {
  const calls: unknown[][] = [];
  const builder = (): Record<string, unknown> => {
    const b: Record<string, unknown> = {};
    for (const m of ['delete', 'insert', 'update', 'upsert', 'select', 'eq', 'in', 'abortSignal'])
      b[m] = (...args: unknown[]) => {
        calls.push([m, ...args]);
        return b;
      };
    b.then = (resolve: (r: Reply) => void) => {
      resolve(replies.shift() ?? { error: null, status: 200 });
    };
    return b;
  };
  const client = {
    from: (table: string) => {
      calls.push(['from', table]);
      return builder();
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const monday = asLocalDate('2026-11-02');

beforeEach(() => {
  localStorage.setItem('grw-auth', JSON.stringify({ refresh_token: 'r', user: { id: 'u1' } }));
});

describe('a reflection with check-in answers', () => {
  it('saves the reflection, then sends each answer on its own: upserting those given, removing those cleared', async () => {
    const { client, calls } = fake([
      { data: [{ id: 5 }], error: null, status: 200 },
      { error: null, status: 201 },
      { error: null, status: 201 },
      { error: null, status: 204 },
    ]);
    const a = await sendWrite(
      {
        kind: 'reflection',
        id: 'w1',
        day: monday,
        mood: 4,
        text: null,
        answers: [
          { question: 1, scale: 3, text: null },
          { question: 2, scale: null, text: 'Busy' },
          { question: 3, scale: null, text: null },
        ],
      },
      'u1',
      client,
    );
    expect(a).toEqual({ status: 204 });
    const onConflict = { onConflict: 'client_id,week_start,question_id' };
    expect(calls).toContainEqual([
      'upsert',
      { client_id: 'u1', week_start: monday, question_id: 1, scale: 3, answer: null },
      onConflict,
    ]);
    expect(calls).toContainEqual([
      'upsert',
      { client_id: 'u1', week_start: monday, question_id: 2, scale: null, answer: 'Busy' },
      onConflict,
    ]);
    expect(calls).toContainEqual(['eq', 'question_id', 3]);
    expect(calls.filter((c) => c[0] === 'from').map((c) => c[1])).toEqual([
      'reflections',
      'checkin_answers',
      'checkin_answers',
      'checkin_answers',
    ]);
  });

  it('with the mood and words emptied, removes the reflection and still sends the answers', async () => {
    const { client, calls } = fake([
      { error: null, status: 204 },
      { error: null, status: 201 },
    ]);
    const a = await sendWrite(
      {
        kind: 'reflection',
        id: 'w2',
        day: monday,
        mood: null,
        text: null,
        answers: [{ question: 1, scale: 5, text: null }],
      },
      'u1',
      client,
    );
    expect(a).toEqual({ status: 204 });
    expect(calls.slice(0, 4)).toEqual([
      ['from', 'reflections'],
      ['delete'],
      ['eq', 'client_id', 'u1'],
      ['eq', 'week_start', monday],
    ]);
  });

  it('with only answers changed, leaves the reflection alone (another device’s included)', async () => {
    const { client, calls } = fake([
      { error: null, status: 201 },
      { error: null, status: 204 },
    ]);
    const a = await sendWrite(
      {
        kind: 'reflection',
        id: 'w3',
        day: monday,
        mood: null,
        text: null,
        answersOnly: true,
        answers: [
          { question: 1, scale: 2, text: null },
          { question: 2, scale: null, text: null },
        ],
      },
      'u1',
      client,
    );
    expect(a).toEqual({ status: 204 });
    expect(calls.filter((c) => c[0] === 'from').map((c) => c[1])).toEqual([
      'checkin_answers',
      'checkin_answers',
    ]);
    expect(calls.some((c) => c[0] === 'from' && c[1] === 'reflections')).toBe(false);
  });

  it('skips an answer refused because its question changed, lands the rest, and says it landed in part', async () => {
    const write = {
      kind: 'reflection' as const,
      id: 'w4',
      day: monday,
      mood: 3,
      text: null,
      answers: [
        { question: 1, scale: 3, text: null },
        { question: 2, scale: null, text: 'Fine' },
      ],
    };
    const changed = fake([
      { data: [{ id: 5 }], error: null, status: 200 },
      { error: { code: '23514', message: "that question isn't yours to answer" }, status: 400 },
      { error: null, status: 201 },
    ]);
    expect(await sendWrite(write, 'u1', changed.client)).toEqual({ status: 200, partial: true });
    expect(changed.calls.filter((c) => c[0] === 'upsert')).toHaveLength(2);
  });

  it('stops at a refusal: of the reflection, of an answer’s week, or as logging closes', async () => {
    const write = {
      kind: 'reflection' as const,
      id: 'w5',
      day: monday,
      mood: 3,
      text: null,
      answers: [
        { question: 1, scale: 3, text: null },
        { question: 2, scale: null, text: null },
      ],
    };
    const refused = fake([{ data: null, error: { code: '42501' }, status: 403 }]);
    expect(await sendWrite(write, 'u1', refused.client)).toEqual({ status: 403, code: '42501' });
    expect(refused.calls.some((c) => c[0] === 'upsert')).toBe(false);

    const old = fake([
      { data: [{ id: 5 }], error: null, status: 200 },
      { error: { code: '23514', message: 'an answer is for this week or last' }, status: 400 },
    ]);
    expect(await sendWrite(write, 'u1', old.client)).toEqual({
      status: 400,
      code: '23514',
      message: 'an answer is for this week or last',
    });
    expect(old.calls.some((c) => c[0] === 'delete')).toBe(false);

    const closed = fake([
      { data: [{ id: 5 }], error: null, status: 200 },
      { error: { code: '42501' }, status: 403 },
    ]);
    expect(await sendWrite(write, 'u1', closed.client)).toEqual({ status: 403, code: '42501' });
  });
});
