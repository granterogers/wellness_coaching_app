import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const supabaseMock = vi.fn(() => Promise.resolve({ functions: { invoke } }));
vi.mock('@/adapters/supabase', () => ({ AUTH_STORAGE_KEY: 'grw-auth', supabase: () => supabaseMock() }));

const { inviteClient, timeZones } = await import('./invite');

const input = {
  fullName: 'Ana Ruiz',
  email: 'ana@example.com',
  locale: 'es',
  timezone: 'Europe/Madrid',
} as const;

/** functions-js wraps a non-2xx answer in a FunctionsHttpError whose context is the Response. */
const httpError = (status: number, body: unknown) => ({
  data: null,
  error: Object.assign(new Error('Edge Function returned a non-2xx status code'), {
    name: 'FunctionsHttpError',
    context: new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  }),
});

beforeEach(() => {
  vi.clearAllMocks();
  supabaseMock.mockImplementation(() => Promise.resolve({ functions: { invoke } }));
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

describe('inviteClient', () => {
  it('sends the details the function expects, in its field names', async () => {
    invoke.mockResolvedValue({ data: { result: 'invited', client_id: 'c1', email: 'sent' }, error: null });
    expect(await inviteClient(input)).toEqual({ kind: 'invited', email: 'sent' });
    expect(invoke).toHaveBeenCalledWith('invite-client', {
      body: { full_name: 'Ana Ruiz', email: 'ana@example.com', locale: 'es', timezone: 'Europe/Madrid' },
    });
  });

  it('says when the link is open but the email did not go', async () => {
    invoke.mockResolvedValue({ data: { result: 'resent', email: 'failed' }, error: null });
    expect(await inviteClient(input)).toEqual({ kind: 'resent', email: 'failed' });
    invoke.mockResolvedValue({ data: { result: 'invited' }, error: null });
    expect(await inviteClient(input)).toEqual({ kind: 'invited', email: 'failed' });
  });

  it('passes each refusal through by name', async () => {
    for (const reason of ['active', 'ended', 'not_client', 'linked_elsewhere'] as const) {
      invoke.mockResolvedValue(httpError(409, { error: reason }));
      expect(await inviteClient(input)).toEqual({ kind: 'refused', reason });
    }
  });

  it('treats an unknown 409 as an error rather than guessing a reason', async () => {
    invoke.mockResolvedValue(httpError(409, { error: 'something_new' }));
    expect(await inviteClient(input)).toEqual({ kind: 'error' });
    invoke.mockResolvedValue(httpError(409, 'not json'));
    expect(await inviteClient(input)).toEqual({ kind: 'error' });
  });

  it('maps the other HTTP answers', async () => {
    invoke.mockResolvedValue(httpError(400, { error: 'invalid_request' }));
    expect(await inviteClient(input)).toEqual({ kind: 'invalid' });
    invoke.mockResolvedValue(httpError(401, { error: 'unauthorised' }));
    expect(await inviteClient(input)).toEqual({ kind: 'signed-out' });
    invoke.mockResolvedValue(httpError(403, { error: 'forbidden' }));
    expect(await inviteClient(input)).toEqual({ kind: 'signed-out' });
    invoke.mockResolvedValue(httpError(500, { error: 'server_error' }));
    expect(await inviteClient(input)).toEqual({ kind: 'error' });
  });

  it('calls a failed fetch offline, and anything else an error', async () => {
    invoke.mockResolvedValue({
      data: null,
      error: Object.assign(new Error('Failed to send a request'), { name: 'FunctionsFetchError' }),
    });
    expect(await inviteClient(input)).toEqual({ kind: 'offline' });
    invoke.mockResolvedValue({
      data: null,
      error: Object.assign(new Error('relay'), { name: 'FunctionsRelayError' }),
    });
    expect(await inviteClient(input)).toEqual({ kind: 'error' });
    invoke.mockResolvedValue({ data: { result: 'no_user' }, error: null });
    expect(await inviteClient(input)).toEqual({ kind: 'error' });
    invoke.mockResolvedValue({ data: null, error: null });
    expect(await inviteClient(input)).toEqual({ kind: 'error' });
  });

  it('calls a thrown network failure offline', async () => {
    invoke.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await inviteClient(input)).toEqual({ kind: 'offline' });
    invoke.mockRejectedValue(new Error('boom'));
    expect(await inviteClient(input)).toEqual({ kind: 'error' });
  });
});

describe('timeZones', () => {
  it('puts the preferred zone first, once', () => {
    const zones = timeZones('Europe/Madrid');
    expect(zones[0]).toBe('Europe/Madrid');
    expect(zones.filter((z) => z === 'Europe/Madrid')).toHaveLength(1);
    expect(zones).toContain('Europe/London');
  });

  it('falls back to a short list when the browser cannot list zones', () => {
    const original = Intl.supportedValuesOf;
    Object.defineProperty(Intl, 'supportedValuesOf', { value: undefined, configurable: true });
    try {
      expect(timeZones()).toEqual(['Europe/London', 'Europe/Madrid', 'UTC']);
    } finally {
      Object.defineProperty(Intl, 'supportedValuesOf', { value: original, configurable: true });
    }
  });
});
