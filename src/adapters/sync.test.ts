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
    for (const m of ['delete', 'insert', 'update', 'select', 'eq', 'maybeSingle', 'abortSignal'])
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
      'u1',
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
    expect(await sendWrite({ kind: 'untick', id: 'x', itemId: 'i1', day }, 'u1', client)).toEqual({
      status: 204,
      code: null,
    });
    expect(await sendWrite({ kind: 'rest', id: 'r', day }, 'u1', client)).toEqual({
      status: 409,
      code: '23505',
    });
    expect(await sendWrite({ kind: 'unrest', id: 'r', day }, 'u1', client)).toEqual({
      status: 204,
      code: null,
    });
    expect(calls).toContainEqual(['insert', { client_id: 'u1', local_date: day }]);
    expect(calls).toContainEqual(['eq', 'programme_item_id', 'i1']);
  });

  it("attaches feedback to the day's tick, and updates it when it exists", async () => {
    const f = { kind: 'feedback' as const, id: 'f1', itemId: 'i1', day, mood: 4, note: null };
    const fresh = fake([
      { data: { id: 7 }, error: null, status: 200 },
      { error: null, status: 201 },
    ]);
    expect(await sendWrite(f, 'u1', fresh.client)).toEqual({ status: 201, code: null });
    expect(fresh.calls).toContainEqual([
      'insert',
      { completion_id: 7, client_id: 'u1', mood: 4, note: null, client_generated_id: 'f1' },
    ]);
    const again = fake([
      { data: { id: 7 }, error: null, status: 200 },
      { error: { code: '23505' }, status: 409 },
      { error: null, status: 204 },
    ]);
    expect(await sendWrite(f, 'u1', again.client)).toEqual({ status: 204, code: null });
    expect(again.calls).toContainEqual(['update', { mood: 4, note: null }]);
    const noTick = fake([{ data: null, error: null, status: 200 }]);
    expect(await sendWrite(f, 'u1', noTick.client)).toEqual({ status: 404 });
    const failed = fake([{ data: null, error: { code: '' }, status: 0 }]);
    expect(await sendWrite(f, 'u1', failed.client)).toEqual({ status: 0, code: '' });
  });

  it('says a voice or video note went with the feeling, and never takes that back on an update', async () => {
    const f = { kind: 'feedback' as const, id: 'f2', itemId: 'i1', day, mood: 3, note: null, spoken: true };
    const fresh = fake([
      { data: { id: 7 }, error: null, status: 200 },
      { error: null, status: 201 },
    ]);
    expect(await sendWrite(f, 'u1', fresh.client)).toEqual({ status: 201, code: null });
    expect(fresh.calls).toContainEqual([
      'insert',
      { completion_id: 7, client_id: 'u1', mood: 3, note: null, client_generated_id: 'f2', spoken: true },
    ]);
    const again = fake([
      { data: { id: 7 }, error: null, status: 200 },
      { error: { code: '23505' }, status: 409 },
      { error: null, status: 204 },
    ]);
    expect(await sendWrite(f, 'u1', again.client)).toEqual({ status: 204, code: null });
    expect(again.calls).toContainEqual(['update', { mood: 3, note: null, spoken: true }]);
    // Without one, the update leaves the column alone (another device's recorded note stays).
    const plain = fake([
      { data: { id: 7 }, error: null, status: 200 },
      { error: { code: '23505' }, status: 409 },
      { error: null, status: 204 },
    ]);
    await sendWrite({ ...f, spoken: false }, 'u1', plain.client);
    expect(plain.calls).toContainEqual(['update', { mood: 3, note: null }]);
  });

  it("changes the week's reflection, adds it when there is none, and changes it after a race", async () => {
    const monday = asLocalDate('2026-11-02');
    const r = { kind: 'reflection' as const, id: 'w1', day: monday, mood: 3, text: 'Calm week' };
    const existing = fake([{ data: [{ id: 5 }], error: null, status: 200 }]);
    expect(await sendWrite(r, 'u1', existing.client)).toEqual({ status: 200, code: null });
    expect(existing.calls).toContainEqual(['update', { mood: 3, text: 'Calm week' }]);
    expect(existing.calls).toContainEqual(['eq', 'client_id', 'u1']);
    expect(existing.calls).toContainEqual(['eq', 'week_start', monday]);
    expect(existing.calls.some((c) => c[0] === 'insert')).toBe(false);

    const none = fake([
      { data: [], error: null, status: 200 },
      { error: null, status: 201 },
    ]);
    expect(await sendWrite(r, 'u1', none.client)).toEqual({ status: 201, code: null });
    expect(none.calls).toContainEqual([
      'insert',
      { client_id: 'u1', week_start: monday, mood: 3, text: 'Calm week' },
    ]);

    const raced = fake([
      { data: [], error: null, status: 200 },
      { error: { code: '23505' }, status: 409 },
      { data: [{ id: 6 }], error: null, status: 200 },
    ]);
    expect(await sendWrite(r, 'u1', raced.client)).toEqual({ status: 200, code: null });
    expect(raced.calls.filter((c) => c[0] === 'update')).toHaveLength(2);

    const refused = fake([{ data: null, error: { code: '42501' }, status: 403 }]);
    expect(await sendWrite(r, 'u1', refused.client)).toEqual({ status: 403, code: '42501' });
    expect(refused.calls.some((c) => c[0] === 'insert')).toBe(false);
  });

  it("reports offline when the client can't load, and auth when signed out", async () => {
    expect(await sendWrite({ kind: 'rest', id: 'r', day }, 'u1')).toEqual({ status: 0 });
    localStorage.clear();
    expect(await sendWrite({ kind: 'rest', id: 'r', day }, 'u1', fake([]).client)).toEqual({ status: 401 });
  });

  it('sends nothing for a queue that belongs to someone no longer signed in', async () => {
    const { client, calls } = fake([]);
    localStorage.setItem('grw-auth', JSON.stringify({ refresh_token: 'r', user: { id: 'u2' } }));
    expect(await sendWrite({ kind: 'rest', id: 'r', day }, 'u1', client)).toEqual({ status: 401 });
    expect(calls).toEqual([]);
  });

  it('gives every request a time limit', async () => {
    const { client, calls } = fake([]);
    await sendWrite({ kind: 'unrest', id: 'r', day }, 'u1', client);
    const limit = calls.find((c) => c[0] === 'abortSignal');
    expect(limit?.[1]).toBeInstanceOf(AbortSignal);
  });

  it('sends a message to the coach once, in the client’s own name, with its write id', async () => {
    const { client, calls } = fake([
      { error: null, status: 201 },
      { error: { code: '23505' }, status: 409 },
    ]);
    const m = { kind: 'message' as const, id: 'm1', coachId: 'c9', body: 'Thank you', sentAt: 'T' };
    expect(await sendWrite(m, 'u1', client)).toEqual({ status: 201, code: null });
    expect(calls.slice(0, 2)).toEqual([
      ['from', 'messages'],
      [
        'insert',
        { coach_id: 'c9', client_id: 'u1', sender: 'client', client_generated_id: 'm1', body: 'Thank you' },
      ],
    ]);
    // A replay the server already has.
    expect(await sendWrite(m, 'u1', client)).toEqual({ status: 409, code: '23505' });
  });
});
