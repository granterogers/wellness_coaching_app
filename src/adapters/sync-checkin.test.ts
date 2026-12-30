import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { asLocalDate } from '@/shared/time';

// A weekly reflection with the coach's check-in answers (DECISIONS 2026-12-30).
vi.mock('./supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.reject(new Error('offline')),
}));
const { sendWrite } = await import('./sync');

type Reply = { data?: unknown; error: { code?: string } | null; status: number };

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
  it('saves the reflection, then upserts the answers given and removes those cleared', async () => {
    const { client, calls } = fake([
      { data: [{ id: 5 }], error: null, status: 200 },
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
    expect(a).toEqual({ status: 204, code: null });
    expect(calls).toContainEqual([
      'upsert',
      [
        { client_id: 'u1', week_start: monday, question_id: 1, scale: 3, answer: null },
        { client_id: 'u1', week_start: monday, question_id: 2, scale: null, answer: 'Busy' },
      ],
      { onConflict: 'client_id,week_start,question_id' },
    ]);
    expect(calls).toContainEqual(['in', 'question_id', [3]]);
    expect(calls.filter((c) => c[0] === 'from').map((c) => c[1])).toEqual([
      'reflections',
      'checkin_answers',
      'checkin_answers',
    ]);
  });

  it('with no mood and no words, removes the reflection and still sends the answers', async () => {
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
    expect(a).toEqual({ status: 201, code: null });
    expect(calls.slice(0, 4)).toEqual([
      ['from', 'reflections'],
      ['delete'],
      ['eq', 'client_id', 'u1'],
      ['eq', 'week_start', monday],
    ]);
    // Nothing cleared: no second call to remove answers.
    expect(calls.filter((c) => c[0] === 'in')).toEqual([]);
  });

  it('only clears, when every answer was taken back', async () => {
    const { client, calls } = fake([
      { data: [{ id: 5 }], error: null, status: 200 },
      { error: null, status: 204 },
    ]);
    await sendWrite(
      {
        kind: 'reflection',
        id: 'w3',
        day: monday,
        mood: 2,
        text: null,
        answers: [{ question: 1, scale: null, text: null }],
      },
      'u1',
      client,
    );
    expect(calls.some((c) => c[0] === 'upsert')).toBe(false);
    expect(calls).toContainEqual(['in', 'question_id', [1]]);
  });

  it('stops at a refusal: of the reflection, or of the answers', async () => {
    const write = {
      kind: 'reflection' as const,
      id: 'w4',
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

    const answers = fake([
      { data: [{ id: 5 }], error: null, status: 200 },
      { error: { code: '23514' }, status: 400 },
    ]);
    expect(await sendWrite(write, 'u1', answers.client)).toEqual({ status: 400, code: '23514' });
    expect(answers.calls.some((c) => c[0] === 'in')).toBe(false);
  });
});
