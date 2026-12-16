import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const rpc = vi.fn<(name: string) => Promise<{ data: unknown; error: unknown }>>();
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ functions: { invoke }, rpc }),
}));
const signOut = vi.fn<(go: (path: string) => void) => Promise<void>>(() => Promise.resolve());
vi.mock('@/adapters/auth', () => ({ signOut: (go: (path: string) => void) => signOut(go) }));

const { deleteMyAccount, leaveDeleted, takeDeletedFlag } = await import('./deleteAccount');

const httpError = (status: number, body: unknown = { error: 'x' }) => ({
  data: null,
  error: new FunctionsHttpError(new Response(JSON.stringify(body), { status })),
});
const noAnswer = { data: null, error: new FunctionsFetchError(new TypeError('offline')) };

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
    expect(await deleteMyAccount()).toBe('failed');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('reports a refusal as such', async () => {
    invoke.mockResolvedValue(httpError(403));
    expect(await deleteMyAccount()).toBe('refused');
  });

  it('after no answer or a server error, asks whether the account is still there', async () => {
    for (const reply of [httpError(500), noAnswer]) {
      invoke.mockResolvedValue(reply);
      rpc.mockResolvedValue({ data: [], error: null });
      expect(await deleteMyAccount()).toBe('deleted');
      rpc.mockResolvedValue({ data: [{ id: 'me', role: 'client' }], error: null });
      expect(await deleteMyAccount()).toBe('failed');
      rpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
      expect(await deleteMyAccount()).toBe('unknown');
    }
    expect(rpc).toHaveBeenCalledWith('my_account');
    invoke.mockRejectedValue(new Error('boom'));
    rpc.mockRejectedValue(new Error('offline'));
    expect(await deleteMyAccount()).toBe('unknown');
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
