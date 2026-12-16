import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ functions: { invoke } }),
}));
const signOut = vi.fn<(go: (path: string) => void) => Promise<void>>(() => Promise.resolve());
vi.mock('@/adapters/auth', () => ({ signOut: (go: (path: string) => void) => signOut(go) }));

const { deleteMyAccount, leaveDeleted } = await import('./deleteAccount');

const httpError = (status: number) => ({
  data: null,
  error: new FunctionsHttpError(new Response(JSON.stringify({ error: 'x' }), { status })),
});

beforeEach(() => {
  vi.clearAllMocks();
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

  it('counts "no account" as done: an earlier attempt finished after its answer was lost', async () => {
    invoke.mockResolvedValue(httpError(404));
    expect(await deleteMyAccount()).toBe('deleted');
  });

  it('tells a refusal apart from a failure worth trying again', async () => {
    invoke.mockResolvedValue(httpError(403));
    expect(await deleteMyAccount()).toBe('refused');
    invoke.mockResolvedValue(httpError(500));
    expect(await deleteMyAccount()).toBe('failed');
    invoke.mockResolvedValue({ data: null, error: new FunctionsFetchError(new TypeError('offline')) });
    expect(await deleteMyAccount()).toBe('failed');
    invoke.mockRejectedValue(new Error('boom'));
    expect(await deleteMyAccount()).toBe('failed');
  });
});

describe('leaveDeleted', () => {
  it('signs out (clearing this device) and lands on sign-in saying the account is gone', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { replace });
    await leaveDeleted();
    expect(signOut).toHaveBeenCalledTimes(1);
    (signOut.mock.calls[0]?.[0] as (path: string) => void)('/join');
    expect(replace).toHaveBeenCalledWith('/join?deleted=1');
    vi.unstubAllGlobals();
  });
});
