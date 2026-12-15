import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { asLocalDate } from '@/shared/time';

vi.mock('./supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.reject(new Error('offline')),
}));
const { sendWrite } = await import('./sync');

const day = asLocalDate('2026-11-03');
type Reply = { data?: unknown; error: { code?: string } | null; status: number };

/** A chainable stand-in for supabase-js: every builder call is recorded; awaiting gives `reply`. */
function fake(replies: Reply[]) {
  const calls: unknown[][] = [];
  const builder = (): Record<string, unknown> => {
    const b: Record<string, unknown> = {};
    for (const m of ['delete', 'insert', 'update', 'select', 'eq', 'maybeSingle'])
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
    rpc: (...args: unknown[]) => {
      calls.push(['rpc', ...args]);
      return builder();
    },
    from: (table: string) => {
      calls.push(['from', table]);
      return builder();
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

beforeEach(() => {
  localStorage.setItem('grw-auth', JSON.stringify({ refresh_token: 'r', user: { id: 'u1' } }));
});

describe('sendWrite', () => {
  it('ticks through record_completion with the queued id', async () => {
    const { client, calls } = fake([{ error: null, status: 200 }]);
    const a = await sendWrite(
      { kind: 'tick', id: 'c1', itemId: 'i1', day, tz: 'Europe/London', status: 'partial', completedAt: 'T' },
      client,
    );
    expect(a).toEqual({ status: 200, code: null });
    expect(calls[0]).toEqual([
      'rpc',
      'record_completion',
      {
        item: 'i1',
        local_date: day,
        tz: 'Europe/London',
        status: 'partial',
        completed_at: 'T',
        client_generated_id: 'c1',
      },
    ]);
  });

  it('undoes, rests and unrests as the signed-in client', async () => {
    const { client, calls } = fake([
      { error: null, status: 204 },
      { error: { code: '23505' }, status: 409 },
      { error: null, status: 204 },
    ]);
    expect(await sendWrite({ kind: 'untick', id: 'x', itemId: 'i1', day }, client)).toEqual({
      status: 204,
      code: null,
    });
    expect(await sendWrite({ kind: 'rest', id: 'r', day }, client)).toEqual({ status: 409, code: '23505' });
    expect(await sendWrite({ kind: 'unrest', id: 'r', day }, client)).toEqual({ status: 204, code: null });
    expect(calls).toContainEqual(['insert', { client_id: 'u1', local_date: day }]);
    expect(calls).toContainEqual(['eq', 'programme_item_id', 'i1']);
  });

  it("attaches feedback to the day's tick, and updates it when it exists", async () => {
    const f = { kind: 'feedback' as const, id: 'f1', itemId: 'i1', day, mood: 4, note: null };
    const fresh = fake([
      { data: { id: 7 }, error: null, status: 200 },
      { error: null, status: 201 },
    ]);
    expect(await sendWrite(f, fresh.client)).toEqual({ status: 201, code: null });
    expect(fresh.calls).toContainEqual([
      'insert',
      { completion_id: 7, client_id: 'u1', mood: 4, note: null, client_generated_id: 'f1' },
    ]);
    const again = fake([
      { data: { id: 7 }, error: null, status: 200 },
      { error: { code: '23505' }, status: 409 },
      { error: null, status: 204 },
    ]);
    expect(await sendWrite(f, again.client)).toEqual({ status: 204, code: null });
    expect(again.calls).toContainEqual(['update', { mood: 4, note: null }]);
    const noTick = fake([{ data: null, error: null, status: 200 }]);
    expect(await sendWrite(f, noTick.client)).toEqual({ status: 404 });
    const failed = fake([{ data: null, error: { code: '' }, status: 0 }]);
    expect(await sendWrite(f, failed.client)).toEqual({ status: 0, code: '' });
  });

  it("reports offline when the client can't load, and auth when signed out", async () => {
    expect(await sendWrite({ kind: 'rest', id: 'r', day })).toEqual({ status: 0 });
    localStorage.clear();
    expect(await sendWrite({ kind: 'rest', id: 'r', day }, fake([]).client)).toEqual({ status: 401 });
  });
});
