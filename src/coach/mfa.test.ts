import { beforeEach, describe, expect, it, vi } from 'vitest';

const mfa = {
  listFactors: vi.fn(),
  getAuthenticatorAssuranceLevel: vi.fn(),
  enroll: vi.fn(),
  unenroll: vi.fn(),
  challengeAndVerify: vi.fn(),
};
const getSession = vi.fn();
const roleRead = vi.fn();
const sb = { auth: { getSession, mfa }, from: vi.fn(() => ({ select: () => ({ eq: roleRead }) })) };
const supabaseMock = vi.fn(() => Promise.resolve(sb));
vi.mock('@/adapters/supabase', () => ({ AUTH_STORAGE_KEY: 'grw-auth', supabase: () => supabaseMock() }));

const { coachAccess, confirmCode, groupSecret, startEnrolment, svgDataUri } = await import('./mfa');

const session = { session: { user: { id: 'coach-1' } } };
const factors = (all: { id: string; factor_type: string; status: string }[]) => ({
  data: { all, totp: all.filter((f) => f.factor_type === 'totp' && f.status === 'verified') },
  error: null,
});
const apiError = (status: number, name = 'AuthApiError', code?: string) =>
  Object.assign(new Error('refused'), { name, status, code });

beforeEach(() => {
  vi.clearAllMocks();
  supabaseMock.mockImplementation(() => Promise.resolve(sb));
  getSession.mockResolvedValue({ data: session, error: null });
  mfa.listFactors.mockResolvedValue(factors([]));
  roleRead.mockResolvedValue({ data: [{ role: 'coach' }], error: null });
  mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
    data: { currentLevel: 'aal1', nextLevel: 'aal1' },
    error: null,
  });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

describe('coachAccess', () => {
  it('sends someone with no session to sign in', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    expect(await coachAccess()).toEqual({ kind: 'signed-out' });
    expect(mfa.listFactors).not.toHaveBeenCalled();
  });

  it('treats a session the server refuses as signed out', async () => {
    mfa.listFactors.mockResolvedValue({ data: null, error: apiError(403) });
    expect(await coachAccess()).toEqual({ kind: 'signed-out' });
    mfa.listFactors.mockResolvedValue({ data: null, error: apiError(401) });
    expect(await coachAccess()).toEqual({ kind: 'signed-out' });
  });

  it('records the role for the client screens: coach remembered, anyone else forgotten', async () => {
    localStorage.setItem('grw-coach:coach-1', '1');
    roleRead.mockResolvedValue({ data: [{ role: 'client' }], error: null });
    expect(await coachAccess()).toEqual({ kind: 'not-coach' });
    expect(localStorage.getItem('grw-coach:coach-1')).toBeNull();
    roleRead.mockResolvedValue({ data: [{ role: 'coach' }], error: null });
    await coachAccess();
    expect(localStorage.getItem('grw-coach:coach-1')).toBe('1');
    localStorage.clear();
  });

  it('never offers a client the authenticator steps', async () => {
    roleRead.mockResolvedValue({ data: [{ role: 'client' }], error: null });
    expect(await coachAccess()).toEqual({ kind: 'not-coach' });
    roleRead.mockResolvedValue({ data: [], error: null });
    expect(await coachAccess()).toEqual({ kind: 'not-coach' });
    expect(sb.from).toHaveBeenCalledWith('profiles');
    expect(mfa.getAuthenticatorAssuranceLevel).not.toHaveBeenCalled();
  });

  it('asks a coach with no authenticator to set one up, ignoring unverified factors', async () => {
    mfa.listFactors.mockResolvedValue(factors([{ id: 'f0', factor_type: 'totp', status: 'unverified' }]));
    expect(await coachAccess()).toEqual({ kind: 'enrol' });
  });

  it('asks a coach with an authenticator for its code', async () => {
    mfa.listFactors.mockResolvedValue(factors([{ id: 'f1', factor_type: 'totp', status: 'verified' }]));
    expect(await coachAccess()).toEqual({ kind: 'challenge', factorId: 'f1' });
  });

  it('lets a coach at AAL2 in', async () => {
    mfa.listFactors.mockResolvedValue(factors([{ id: 'f1', factor_type: 'totp', status: 'verified' }]));
    mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: 'aal2', nextLevel: 'aal2' },
      error: null,
    });
    expect(await coachAccess()).toEqual({ kind: 'ready' });
  });

  it('treats a refresh that cannot reach the server as offline, never as signed out', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: apiError(0, 'AuthRetryableFetchError') });
    expect(await coachAccess()).toEqual({ kind: 'offline' });
    getSession.mockResolvedValue({ data: { session: null }, error: apiError(400) });
    expect(await coachAccess()).toEqual({ kind: 'signed-out' });
  });

  it('shows the error state for a coach whose only verified factor is not TOTP', async () => {
    mfa.listFactors.mockResolvedValue(factors([{ id: 'p1', factor_type: 'phone', status: 'verified' }]));
    expect(await coachAccess()).toEqual({ kind: 'error' });
  });

  it('reads a missing role answer as not the coach', async () => {
    roleRead.mockResolvedValue({ data: null, error: null });
    expect(await coachAccess()).toEqual({ kind: 'not-coach' });
  });

  it('reports offline and other failures so the screen can offer a retry', async () => {
    mfa.listFactors.mockResolvedValue({ data: null, error: apiError(0, 'AuthRetryableFetchError') });
    expect(await coachAccess()).toEqual({ kind: 'offline' });
    mfa.listFactors.mockResolvedValue(factors([]));
    roleRead.mockResolvedValue({ data: null, error: { message: 'boom', code: 'XX000' } });
    expect(await coachAccess()).toEqual({ kind: 'error' });
    roleRead.mockResolvedValue({ data: [{ role: 'coach' }], error: null });
    mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: null, error: apiError(500) });
    expect(await coachAccess()).toEqual({ kind: 'error' });
    getSession.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await coachAccess()).toEqual({ kind: 'offline' });
  });

  it('reports a build with no back end as an error', async () => {
    supabaseMock.mockImplementation(() => Promise.reject(new Error('Supabase is not configured')));
    expect(await coachAccess()).toEqual({ kind: 'error' });
  });
});

describe('startEnrolment', () => {
  const enrolled = {
    data: { id: 'f2', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABCDEFGHIJKLMNOP' } },
    error: null,
  };

  it('removes an abandoned, unverified factor before adding a new one', async () => {
    mfa.listFactors.mockResolvedValue(
      factors([
        { id: 'old', factor_type: 'totp', status: 'unverified' },
        { id: 'phone', factor_type: 'phone', status: 'unverified' },
      ]),
    );
    mfa.unenroll.mockResolvedValue({ data: {}, error: null });
    mfa.enroll.mockResolvedValue(enrolled);
    expect(await startEnrolment()).toEqual({
      factorId: 'f2',
      qr: 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E',
      secret: 'ABCDEFGHIJKLMNOP',
    });
    expect(mfa.unenroll).toHaveBeenCalledTimes(1);
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'old' });
    expect(mfa.enroll).toHaveBeenCalledWith({
      factorType: 'totp',
      friendlyName: 'Authenticator app',
      issuer: 'GR Wellness',
    });
  });

  it('runs one enrolment at a time', async () => {
    mfa.enroll.mockResolvedValue(enrolled);
    const [a, b] = await Promise.all([startEnrolment(), startEnrolment()]);
    expect(a).toEqual(b);
    expect(mfa.enroll).toHaveBeenCalledTimes(1);
    await startEnrolment();
    expect(mfa.enroll).toHaveBeenCalledTimes(2);
  });

  it('stops without enrolling when the clean-up fails', async () => {
    mfa.listFactors.mockResolvedValue(factors([{ id: 'old', factor_type: 'totp', status: 'unverified' }]));
    mfa.unenroll.mockResolvedValue({ data: null, error: apiError(500) });
    expect(await startEnrolment()).toBe('error');
    expect(mfa.enroll).not.toHaveBeenCalled();
  });

  it('reports offline and refusals', async () => {
    mfa.listFactors.mockResolvedValue({ data: null, error: apiError(0, 'AuthRetryableFetchError') });
    expect(await startEnrolment()).toBe('offline');
    mfa.listFactors.mockResolvedValue(factors([]));
    mfa.enroll.mockResolvedValue({ data: null, error: apiError(422) });
    expect(await startEnrolment()).toBe('error');
    mfa.enroll.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await startEnrolment()).toBe('offline');
    supabaseMock.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await startEnrolment()).toBe('offline');
    supabaseMock.mockImplementation(() => Promise.reject(new Error('Supabase is not configured')));
    expect(await startEnrolment()).toBe('error');
  });
});

describe('confirmCode', () => {
  it('maps the answers', async () => {
    mfa.challengeAndVerify.mockResolvedValue({ data: {}, error: null });
    expect(await confirmCode('f1', '123456')).toBe('ok');
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f1', code: '123456' });
    mfa.challengeAndVerify.mockResolvedValue({
      data: null,
      error: apiError(422, 'AuthApiError', 'mfa_verification_failed'),
    });
    expect(await confirmCode('f1', '000000')).toBe('invalid');
    mfa.challengeAndVerify.mockResolvedValue({
      data: null,
      error: apiError(422, 'AuthApiError', 'mfa_challenge_expired'),
    });
    expect(await confirmCode('f1', '000000')).toBe('invalid');
    mfa.challengeAndVerify.mockResolvedValue({ data: null, error: apiError(429) });
    expect(await confirmCode('f1', '000000')).toBe('limited');
    mfa.challengeAndVerify.mockResolvedValue({ data: null, error: apiError(0, 'AuthRetryableFetchError') });
    expect(await confirmCode('f1', '000000')).toBe('offline');
    mfa.challengeAndVerify.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await confirmCode('f1', '000000')).toBe('offline');
    mfa.challengeAndVerify.mockRejectedValue(new Error('odd'));
    expect(await confirmCode('f1', '000000')).toBe('error');
  });

  it('reads a 422 with no error code as a refused code', async () => {
    mfa.challengeAndVerify.mockResolvedValue({ data: null, error: apiError(422) });
    expect(await confirmCode('f1', '000000')).toBe('invalid');
  });

  it('never blames the code when no code could work', async () => {
    // The factor was deleted (the recovery path in SETUP) or another tab replaced it.
    mfa.challengeAndVerify.mockResolvedValue({
      data: null,
      error: apiError(404, 'AuthApiError', 'mfa_factor_not_found'),
    });
    expect(await confirmCode('f1', '123456')).toBe('error');
    mfa.challengeAndVerify.mockResolvedValue({ data: null, error: apiError(500) });
    expect(await confirmCode('f1', '123456')).toBe('error');
    mfa.challengeAndVerify.mockResolvedValue({
      data: null,
      error: apiError(403, 'AuthApiError', 'session_not_found'),
    });
    expect(await confirmCode('f1', '123456')).toBe('signed-out');
    mfa.challengeAndVerify.mockResolvedValue({ data: null, error: apiError(400, 'AuthSessionMissingError') });
    expect(await confirmCode('f1', '123456')).toBe('signed-out');
  });
});

describe('groupSecret', () => {
  it('groups the key in fours', () => {
    expect(groupSecret('ABCDEFGHIJKLMNOP')).toBe('ABCD EFGH IJKL MNOP');
    expect(groupSecret('ABCDEF')).toBe('ABCD EF');
    expect(groupSecret('AB CD')).toBe('ABCD');
    expect(groupSecret('')).toBe('');
  });
});

describe('svgDataUri', () => {
  it('percent-encodes the raw SVG supabase-js returns', () => {
    expect(svgDataUri('data:image/svg+xml;utf-8,<svg fill="#000"/>')).toBe(
      'data:image/svg+xml;charset=utf-8,%3Csvg%20fill%3D%22%23000%22%2F%3E',
    );
  });
  it('leaves any other value alone', () => {
    expect(svgDataUri('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });
});
