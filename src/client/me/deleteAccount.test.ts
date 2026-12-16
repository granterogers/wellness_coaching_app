import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const getUser = vi.fn<() => Promise<{ data: { user: unknown }; error: unknown }>>();
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ functions: { invoke }, auth: { getUser } }),
}));
const signOut = vi.fn<(go: (path: string) => void) => Promise<void>>(() => Promise.resolve());
vi.mock('@/adapters/auth', () => ({ signOut: (go: (path: string) => void) => signOut(go) }));

const { deleteMyAccount, leaveDeleted, takeDeletedFlag } = await import('./deleteAccount');

const httpError = (status: number, body: unknown = { error: 'x' }) => ({
  data: null,
  error: new FunctionsHttpError(new Response(JSON.stringify(body), { status })),
});
const noAnswer = { data: null, error: new FunctionsFetchError(new TypeError('offline')) };
const there = { data: { user: { id: 'me' } }, error: null };
const gone = { data: { user: null }, error: { code: 'user_not_found', status: 403 } };
const cannotTell = { data: { user: null }, error: { code: undefined, status: 0 } };

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('deleteMyAccount', () => {
  it('asks the function with the confirmation, and reports the account deleted', async () => {
    invoke.mockResolvedValue({ data: { deleted: true }, error: null });
    expect(await deleteMyAccount()).toBe('deleted');
    expect(invoke).toHaveBeenCalledWith('delete-account', {
      body: { confirm: 'delete my account' },
      timeout: 30_000,
    });
  });

  it('counts the function’s own "no account" as done, but never a 404 from anything else', async () => {
    invoke.mockResolvedValue(httpError(404, { error: 'no_account' }));
    expect(await deleteMyAccount()).toBe('deleted');
    // The gateway, when the function isn't deployed.
    invoke.mockResolvedValue(
      httpError(404, { code: 'NOT_FOUND', message: 'Requested function was not found' }),
    );
    getUser.mockResolvedValue(there);
    expect(await deleteMyAccount()).toBe('unknown');
    getUser.mockResolvedValue(gone);
    expect(await deleteMyAccount()).toBe('deleted');
  });

  it('counts a success only when the function says so', async () => {
    invoke.mockResolvedValue({ data: 'ok', error: null });
    getUser.mockResolvedValue(there);
    expect(await deleteMyAccount()).toBe('unknown');
  });

  it('reports a refusal as such', async () => {
    invoke.mockResolvedValue(httpError(403, { error: 'forbidden' }));
    expect(await deleteMyAccount()).toBe('refused');
  });

  it('after anything unclear, asks Auth whether the account is still there', async () => {
    for (const reply of [httpError(500, { error: 'try_again' }), httpError(401), httpError(502), noAnswer]) {
      invoke.mockResolvedValue(reply);
      getUser.mockResolvedValue(gone);
      expect(await deleteMyAccount()).toBe('deleted');
      getUser.mockResolvedValue(cannotTell);
      expect(await deleteMyAccount()).toBe('unknown');
    }
    expect(getUser).toHaveBeenCalled();
    invoke.mockRejectedValue(new Error('boom'));
    getUser.mockRejectedValue(new Error('offline'));
    expect(await deleteMyAccount()).toBe('unknown');
  });

  it('says "not deleted" only once the function itself has given up', async () => {
    getUser.mockResolvedValue(there);
    invoke.mockResolvedValue(httpError(500, { error: 'try_again' }));
    expect(await deleteMyAccount()).toBe('failed');
    // No answer, a session the function refused, or a gateway error: it may still be working.
    for (const reply of [noAnswer, httpError(401), httpError(502)]) {
      invoke.mockResolvedValue(reply);
      expect(await deleteMyAccount()).toBe('unknown');
    }
  });
});

describe('leaveDeleted and the note on sign-in', () => {
  it('signs out (clearing this device), then leaves a one-time note for sign-in', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { replace });
    await leaveDeleted();
    expect(signOut).toHaveBeenCalledTimes(1);
    (signOut.mock.calls[0]?.[0] as (path: string) => void)('/join');
    expect(replace).toHaveBeenCalledWith('/join');
    expect(takeDeletedFlag()).toBe(true);
    // Read once: a reload, or a link someone sends, shows nothing.
    expect(takeDeletedFlag()).toBe(false);
  });
});
