import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const rpc = vi.fn();
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ functions: { invoke }, rpc }),
}));
const invalidate = vi.fn(() => Promise.resolve());
vi.mock('@/app/queryClient', () => ({ queryClient: { invalidateQueries: invalidate } }));

const { askForCode, confirmCode, fromHttpError, fromRow, saveSwitches, SEND_TIMEOUT_MS, sendTestEmail } =
  await import('./data');

const httpError = (status: number, body: unknown) => ({
  data: null,
  error: new FunctionsHttpError(new Response(JSON.stringify(body), { status })),
});

const SWITCHES = { dailyDigest: true, digestTime: '07:30', onFirstSignin: true, onSetupDone: true };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

describe('the settings row', () => {
  it('reads the RPC’s row, the time to the minute', () => {
    expect(
      fromRow({
        address: null,
        sign_in_address: 'coach@example.com',
        pending_address: 'other@example.com',
        code_expires_at: '2027-01-14T07:46:00Z',
        daily_digest: true,
        digest_time: '07:30:00',
        on_first_signin: false,
        on_setup_done: true,
        timezone: 'Europe/London',
      }),
    ).toEqual({
      address: null,
      signInAddress: 'coach@example.com',
      pendingAddress: 'other@example.com',
      codeExpiresAt: '2027-01-14T07:46:00Z',
      dailyDigest: true,
      digestTime: '07:30',
      onFirstSignin: false,
      onSetupDone: true,
      timezone: 'Europe/London',
    });
  });
});

describe('asking coach-notify', () => {
  it('sends the action and the address, and reads "sent"', async () => {
    invoke.mockResolvedValue({ data: { result: 'sent' }, error: null });
    expect(await askForCode('other@example.com')).toBe('sent');
    expect(invoke).toHaveBeenCalledWith('coach-notify', {
      body: { action: 'code', address: 'other@example.com' },
      timeout: SEND_TIMEOUT_MS,
    });
    expect(invalidate).toHaveBeenCalled();
  });

  it('the address already confirmed is confirmed at once', async () => {
    invoke.mockResolvedValue({ data: { result: 'confirmed' }, error: null });
    expect(await askForCode('coach@example.com')).toBe('confirmed');
  });

  it('a test email', async () => {
    invoke.mockResolvedValue({ data: { result: 'sent' }, error: null });
    expect(await sendTestEmail()).toBe('sent');
    expect(invoke).toHaveBeenCalledWith('coach-notify', {
      body: { action: 'test' },
      timeout: SEND_TIMEOUT_MS,
    });
  });

  it('maps each refusal to its words', async () => {
    const cases: [number, unknown, string][] = [
      [401, { error: 'unauthorised' }, 'signed-out'],
      [403, { error: 'not_allowed' }, 'signed-out'],
      [400, { error: 'invalid_address' }, 'invalid'],
      [429, { error: 'too_many' }, 'too_many'],
      [409, { error: 'no_address' }, 'no_address'],
      [502, { error: 'not_sent' }, 'not_sent'],
      [502, { error: 'try_again' }, 'error'],
      [500, { error: 'try_again' }, 'error'],
    ];
    for (const [status, body, want] of cases) {
      invoke.mockResolvedValueOnce(httpError(status, body));
      expect(await sendTestEmail(), `${String(status)} ${JSON.stringify(body)}`).toBe(want);
    }
  });

  it('no network: offline; an answer it doesn’t know: error', async () => {
    invoke.mockResolvedValueOnce({
      data: null,
      error: new FunctionsFetchError(new TypeError('Failed to fetch')),
    });
    expect(await askForCode('x@example.com')).toBe('offline');
    invoke.mockResolvedValueOnce({ data: { result: 'surprise' }, error: null });
    expect(await askForCode('x@example.com')).toBe('error');
    invoke.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await sendTestEmail()).toBe('offline');
  });

  it('reads a body that isn’t JSON as an error', async () => {
    expect(await fromHttpError(new Response('nope', { status: 502 }))).toBe('error');
  });
});

describe('the RPCs', () => {
  it('saves the switches in the RPC’s names', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(
      await saveSwitches({ dailyDigest: true, digestTime: '06:45', onFirstSignin: true, onSetupDone: false }),
    ).toBe('saved');
    expect(rpc).toHaveBeenCalledWith('set_coach_email_settings', {
      daily_digest: true,
      digest_time: '06:45',
      on_first_signin: true,
      on_setup_done: false,
    });
    expect(invalidate).toHaveBeenCalled();
  });

  it('a refusal (no longer at AAL2) asks to sign in again; anything else fails', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'not allowed' } });
    expect(await saveSwitches(SWITCHES)).toBe('signed-out');
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST303', message: 'JWT expired' } });
    expect(await saveSwitches(SWITCHES)).toBe('signed-out');
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'boom' } });
    expect(await saveSwitches(SWITCHES)).toBe('error');
    rpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await saveSwitches(SWITCHES)).toBe('offline');
  });

  it('a code: each of Postgres’s answers, and nothing else', async () => {
    for (const answer of ['confirmed', 'wrong', 'expired', 'too_many', 'none']) {
      rpc.mockResolvedValueOnce({ data: answer, error: null });
      expect(await confirmCode('123456')).toBe(answer);
    }
    rpc.mockResolvedValueOnce({ data: 'odd', error: null });
    expect(await confirmCode('123456')).toBe('error');
    expect(rpc).toHaveBeenCalledWith('confirm_coach_email', { code: '123456' });
  });
});

describe('the message alert (DECISIONS 2026-12-30)', () => {
  it('reads the switch when the server has it', () => {
    expect(
      fromRow({
        address: 'coach@example.com',
        sign_in_address: 'coach@example.com',
        pending_address: null,
        code_expires_at: null,
        daily_digest: false,
        digest_time: '07:30:00',
        on_first_signin: false,
        on_setup_done: false,
        on_message: true,
        timezone: 'Europe/London',
      }).onMessage,
    ).toBe(true);
  });

  it('saves the switch through its own RPC, and says why not', async () => {
    const { saveMessageAlerts } = await import('./data');
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await saveMessageAlerts(true)).toBe('saved');
    expect(rpc).toHaveBeenCalledWith('set_coach_message_alerts', { on_message: true });
    expect(invalidate).toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'not allowed' } });
    expect(await saveMessageAlerts(false)).toBe('signed-out');
    rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'say' } });
    expect(await saveMessageAlerts(false)).toBe('error');
  });
});
