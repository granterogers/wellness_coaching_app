import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get as getKeyval, keys, set as setKeyval } from 'idb-keyval';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const linkRead = vi.fn();
const sb = {
  auth: { signOut: vi.fn(), verifyOtp: vi.fn(), signInWithOtp: vi.fn() },
  rpc: vi.fn(),
  from: vi.fn(() => ({ select: () => ({ eq: linkRead }) })),
};
const supabaseMock = vi.fn(() => Promise.resolve(sb));
vi.mock('./supabase', () => ({ AUTH_STORAGE_KEY: 'grw-auth', supabase: () => supabaseMock() }));

const {
  activateMembership,
  clearLocalData,
  forgetCoach,
  hasLocalSession,
  isKnownCoach,
  onCoachKnown,
  rememberCoach,
  sendCode,
  signOut,
  verifyCode,
} = await import('./auth');

function openDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('s');
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('open failed'));
    };
  });
}

async function databaseNames(): Promise<string[]> {
  return (await indexedDB.databases()).map((d) => d.name ?? '').sort();
}

const storedSession = (userId = 'u1') =>
  JSON.stringify({ access_token: 'a', refresh_token: 'r', user: { id: userId } });

beforeEach(() => {
  // A fresh IndexedDB per test: a delete left queued behind an open connection (as idb-keyval's is)
  // would otherwise hold up the next test's databases.
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.clearAllMocks();
  supabaseMock.mockImplementation(() => Promise.resolve(sb));
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('hasLocalSession', () => {
  it('is true only for a stored session with a refresh token', () => {
    expect(hasLocalSession()).toBe(false);
    localStorage.setItem('grw-auth', 'not json');
    expect(hasLocalSession()).toBe(false);
    localStorage.setItem('grw-auth', 'null');
    expect(hasLocalSession()).toBe(false);
    localStorage.setItem('grw-auth', JSON.stringify({ access_token: 'a' }));
    expect(hasLocalSession()).toBe(false);
    localStorage.setItem('grw-auth', JSON.stringify({ refresh_token: '' }));
    expect(hasLocalSession()).toBe(false);
    localStorage.setItem('grw-auth', storedSession());
    expect(hasLocalSession()).toBe(true);
  });
});

describe('clearLocalData', () => {
  it('empties web storage, every IndexedDB database and the runtime caches, keeping the precache', async () => {
    localStorage.setItem('grw-auth', storedSession());
    sessionStorage.setItem('draft', 'x');
    await setKeyval('queued-write', { client_generated_id: '1' });
    (await openDb('tanstack-query')).close();
    expect(await databaseNames()).toEqual(['keyval-store', 'tanstack-query']);

    const deleted: string[] = [];
    vi.stubGlobal('caches', {
      keys: () => Promise.resolve(['workbox-precache-v2-https://app/', 'images', 'fonts']),
      delete: (key: string) => {
        deleted.push(key);
        return Promise.resolve(true);
      },
    });

    await clearLocalData();

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(deleted.sort()).toEqual(['fonts', 'images']);
    // idb-keyval keeps its connection open, so its delete stays queued until the page goes away
    // (signOut's reload); every other database is gone already.
    expect(await databaseNames()).not.toContain('tanstack-query');
  });

  it('finishes even when an open connection blocks a delete', async () => {
    const held = await openDb('held');
    await expect(clearLocalData()).resolves.toBeUndefined();
    held.close();
  });

  it('a second clear-up while the first delete is still queued does not hang', async () => {
    await setKeyval('queued-write', 1);
    await clearLocalData();
    await setKeyval('queued-write', 2).catch(() => undefined);
    await expect(clearLocalData()).resolves.toBeUndefined();
  });
});

describe('clearLocalData, keeping what is not yet sent', () => {
  it('keeps each account’s unsent writes and voice notes, and drops everything else', async () => {
    localStorage.setItem('grw-auth', storedSession());
    await setKeyval('grw-queue:u1', [{ client_generated_id: '1' }]);
    await setKeyval('grw-voice:u1', [{ id: 'v1' }]);
    await setKeyval('grw-voice-audio:u1:v1', 'audio');
    await setKeyval('grw-query-cache:u1', { clientState: {} });
    await setKeyval('queued-write', 'other');
    (await openDb('tanstack-query')).close();
    vi.stubGlobal('caches', { keys: () => Promise.resolve([]), delete: () => Promise.resolve(true) });

    await clearLocalData({ keepUnsent: true });

    expect(localStorage.length).toBe(0);
    expect((await keys()).sort()).toEqual(['grw-queue:u1', 'grw-voice-audio:u1:v1', 'grw-voice:u1']);
    expect(await getKeyval('grw-queue:u1')).toEqual([{ client_generated_id: '1' }]);
    expect(await databaseNames()).not.toContain('tanstack-query');
  });
});

describe('signOut', () => {
  it('ends the session locally, clears local data, then reloads into /join', async () => {
    localStorage.setItem('grw-auth', storedSession());
    (await openDb('tanstack-query')).close();
    const go = vi.fn();
    await signOut(go);
    expect(sb.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(localStorage.length).toBe(0);
    expect(await databaseNames()).not.toContain('tanstack-query');
    expect(go).toHaveBeenCalledWith('/join');
  });

  it('still clears and reloads when the back end cannot be reached', async () => {
    supabaseMock.mockImplementation(() => Promise.reject(new Error('offline')));
    localStorage.setItem('grw-auth', storedSession());
    const go = vi.fn();
    await signOut(go);
    expect(localStorage.length).toBe(0);
    expect(go).toHaveBeenCalledWith('/join');
  });
});

describe('activateMembership', () => {
  it('keeps calling the RPC until the client’s own link reads as accepted, then stops', async () => {
    localStorage.setItem('grw-auth', storedSession('u1'));
    sb.rpc.mockResolvedValueOnce({ error: { message: 'boom' } });
    await activateMembership();
    expect(localStorage.getItem('grw-activated:u1')).toBeNull();
    expect(linkRead).not.toHaveBeenCalled();

    // The RPC answered but changed nothing (the invite was withdrawn): keep trying.
    sb.rpc.mockResolvedValueOnce({ error: null });
    linkRead.mockResolvedValueOnce({ data: [{ status: 'withdrawn' }], error: null });
    await activateMembership();
    expect(localStorage.getItem('grw-activated:u1')).toBeNull();

    // The link can't be read: keep trying.
    sb.rpc.mockResolvedValueOnce({ error: null });
    linkRead.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await activateMembership();
    expect(localStorage.getItem('grw-activated:u1')).toBeNull();

    sb.rpc.mockResolvedValueOnce({ error: null });
    linkRead.mockResolvedValueOnce({ data: [{ status: 'active' }], error: null });
    await activateMembership();
    expect(localStorage.getItem('grw-activated:u1')).toBe('1');
    expect(sb.from).toHaveBeenCalledWith('coach_clients');
    expect(linkRead).toHaveBeenLastCalledWith('client_id', 'u1');

    await activateMembership();
    expect(sb.rpc).toHaveBeenCalledTimes(4);
    expect(sb.rpc).toHaveBeenCalledWith('activate_my_membership');
  });

  it('a coach has nothing to activate: the profile role ends the retries for good', async () => {
    localStorage.setItem('grw-auth', storedSession('c1'));
    sb.rpc.mockResolvedValue({ error: null });
    linkRead
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [{ role: 'coach' }], error: null });
    await activateMembership();
    expect(sb.from).toHaveBeenLastCalledWith('profiles');
    expect(linkRead).toHaveBeenLastCalledWith('id', 'c1');
    expect(localStorage.getItem('grw-activated:c1')).toBe('1');
    await activateMembership();
    expect(sb.rpc).toHaveBeenCalledTimes(1);
  });

  it('no link and no readable coach role (a client whose invite was removed) keeps trying', async () => {
    localStorage.setItem('grw-auth', storedSession('u6'));
    sb.rpc.mockResolvedValue({ error: null });
    linkRead
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [{ role: 'client' }], error: null })
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await activateMembership();
    await activateMembership();
    expect(localStorage.getItem('grw-activated:u6')).toBeNull();
    expect(sb.rpc).toHaveBeenCalledTimes(2);
  });

  it('a withdrawn invite keeps trying on every trigger, so a re-sent invite is accepted', async () => {
    localStorage.setItem('grw-auth', storedSession('u5'));
    sb.rpc.mockResolvedValue({ error: null });
    linkRead
      .mockResolvedValueOnce({ data: [{ status: 'withdrawn' }], error: null })
      .mockResolvedValueOnce({ data: [{ status: 'withdrawn' }], error: null })
      .mockResolvedValueOnce({ data: [{ status: 'active' }], error: null });
    await activateMembership();
    await activateMembership();
    expect(localStorage.getItem('grw-activated:u5')).toBeNull();
    // Re-invited (the same row returns to invited) and accepted on the next foreground trigger.
    await activateMembership();
    expect(sb.rpc).toHaveBeenCalledTimes(3);
    expect(localStorage.getItem('grw-activated:u5')).toBe('1');
    expect(sb.from).not.toHaveBeenCalledWith('profiles');
  });

  it('runs once at a time: triggers that fire together share one attempt', async () => {
    localStorage.setItem('grw-auth', storedSession('u4'));
    sb.rpc.mockResolvedValue({ error: null });
    linkRead.mockResolvedValue({ data: [{ status: 'paused' }], error: null });
    await Promise.all([activateMembership(), activateMembership(), activateMembership()]);
    expect(sb.rpc).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('grw-activated:u4')).toBe('1');
  });

  it('does nothing without a signed-in user and never throws', async () => {
    await activateMembership();
    expect(sb.rpc).not.toHaveBeenCalled();
    supabaseMock.mockImplementation(() => Promise.reject(new Error('offline')));
    await expect(activateMembership('u2')).resolves.toBeUndefined();
  });
});

describe('verifyCode', () => {
  it('signs in without waiting for activation, and activates the membership', async () => {
    sb.auth.verifyOtp.mockResolvedValue({ data: { session: { user: { id: 'u3' } } }, error: null });
    // An activation that hasn't answered must not hold up getting in.
    let answer: (value: { error: null }) => void = () => undefined;
    sb.rpc.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    linkRead.mockResolvedValueOnce({ data: [{ status: 'active' }], error: null });
    await expect(verifyCode('ana@example.com', '123456')).resolves.toBe('ok');
    expect(sb.auth.verifyOtp).toHaveBeenCalledWith({
      email: 'ana@example.com',
      token: '123456',
      type: 'email',
    });
    await vi.waitFor(() => {
      expect(sb.rpc).toHaveBeenCalledWith('activate_my_membership');
    });
    expect(localStorage.getItem('grw-activated:u3')).toBeNull();
    answer({ error: null });
    await vi.waitFor(() => {
      expect(localStorage.getItem('grw-activated:u3')).toBe('1');
    });
  });

  it('a refused code is invalid; an unreachable server is offline', async () => {
    sb.auth.verifyOtp.mockResolvedValueOnce({
      data: { session: null },
      error: new Error('Token has expired'),
    });
    await expect(verifyCode('a@b.co', '000000')).resolves.toBe('invalid');

    sb.auth.verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: null });
    await expect(verifyCode('a@b.co', '000000')).resolves.toBe('invalid');

    const retryable = Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError' });
    sb.auth.verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: retryable });
    await expect(verifyCode('a@b.co', '000000')).resolves.toBe('offline');

    sb.auth.verifyOtp.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(verifyCode('a@b.co', '000000')).resolves.toBe('offline');

    sb.auth.verifyOtp.mockRejectedValueOnce(new Error('weird'));
    await expect(verifyCode('a@b.co', '000000')).resolves.toBe('invalid');
  });

  it('is offline whenever the device says so', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    sb.auth.verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: new Error('anything') });
    await expect(verifyCode('a@b.co', '000000')).resolves.toBe('offline');
  });
});

describe('sendCode', () => {
  it('reports every server answer as sent, and only an unreachable server as offline', async () => {
    sb.auth.signInWithOtp.mockResolvedValueOnce({ data: {}, error: null });
    await expect(sendCode('ana@example.com')).resolves.toBe('sent');
    expect(sb.auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'ana@example.com',
      options: { shouldCreateUser: false },
    });

    sb.auth.signInWithOtp.mockResolvedValueOnce({
      data: {},
      error: new Error('Signups not allowed for otp'),
    });
    await expect(sendCode('who@example.com')).resolves.toBe('sent');

    const retryable = Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError' });
    sb.auth.signInWithOtp.mockResolvedValueOnce({ data: {}, error: retryable });
    await expect(sendCode('ana@example.com')).resolves.toBe('offline');

    supabaseMock.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(sendCode('ana@example.com')).resolves.toBe('offline');
  });
});

describe('isKnownCoach', () => {
  const b64url = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const withToken = (aal: string, userId = 'u1') =>
    JSON.stringify({
      access_token: `${b64url({ alg: 'HS256' })}.${b64url({ sub: userId, aal })}.sig`,
      refresh_token: 'r',
      user: { id: userId },
    });
  const listen = () => {
    const heard = vi.fn();
    return { heard, stop: onCoachKnown(heard) };
  };

  it('is false with no session, and for a client', () => {
    expect(isKnownCoach()).toBe(false);
    localStorage.setItem('grw-auth', withToken('aal1'));
    expect(isKnownCoach()).toBe(false);
  });

  it('never trusts the token: a client who enrolled an authenticator (AAL2) is still a client', () => {
    localStorage.setItem('grw-auth', withToken('aal2'));
    expect(isKnownCoach()).toBe(false);
  });

  it('is true once activation has read the coach role, and tells listeners', async () => {
    localStorage.setItem('grw-auth', withToken('aal1', 'c2'));
    const { heard, stop } = listen();
    try {
      sb.rpc.mockResolvedValue({ error: null });
      linkRead
        .mockResolvedValueOnce({ data: [], error: null })
        .mockResolvedValueOnce({ data: [{ role: 'coach' }], error: null });
      await activateMembership();
      expect(isKnownCoach()).toBe(true);
      expect(heard).toHaveBeenCalledOnce();
    } finally {
      stop();
    }
  });

  it('no link and the client role: nothing recorded, nobody told', async () => {
    localStorage.setItem('grw-auth', withToken('aal1', 'u7'));
    const { heard, stop } = listen();
    try {
      sb.rpc.mockResolvedValue({ error: null });
      linkRead
        .mockResolvedValueOnce({ data: [], error: null })
        .mockResolvedValueOnce({ data: [{ role: 'client' }], error: null });
      await activateMembership();
      expect(isKnownCoach()).toBe(false);
      expect(heard).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });

  it('a client whose link is accepted is never taken for the coach', async () => {
    localStorage.setItem('grw-auth', withToken('aal1', 'u9'));
    const { heard, stop } = listen();
    try {
      sb.rpc.mockResolvedValue({ error: null });
      linkRead.mockResolvedValueOnce({ data: [{ status: 'active' }], error: null });
      await activateMembership();
      expect(isKnownCoach()).toBe(false);
      expect(heard).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });

  it('is per account: another account’s record on a shared device does not count', () => {
    localStorage.setItem('grw-coach:c2', '1');
    localStorage.setItem('grw-auth', withToken('aal1', 'u1'));
    expect(isKnownCoach()).toBe(false);
  });

  it('remember tells listeners once; forget clears it', () => {
    localStorage.setItem('grw-auth', withToken('aal1', 'c3'));
    const { heard, stop } = listen();
    try {
      rememberCoach();
      rememberCoach();
      expect(isKnownCoach()).toBe(true);
      expect(heard).toHaveBeenCalledOnce();
      forgetCoach();
      expect(isKnownCoach()).toBe(false);
    } finally {
      stop();
    }
  });
});
