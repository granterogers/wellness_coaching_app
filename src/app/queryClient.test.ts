import 'fake-indexeddb/auto';
import { clear, get, set } from 'idb-keyval';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.reject(new Error('unused')),
}));
const { clientKey, perUserStorage, persistable } = await import('./queryClient');

const signIn = (id: string) => {
  localStorage.setItem('grw-auth', JSON.stringify({ refresh_token: 'r', user: { id } }));
};

beforeEach(async () => {
  await clear();
  localStorage.clear();
});

describe('persistable', () => {
  it("keeps only the signed-in client's own answered queries", () => {
    expect(persistable(['client', 'u1', 'today'], 'success', 'u1')).toBe(true);
    expect(persistable(['client', 'u1', 'today'], 'error', 'u1')).toBe(false);
    expect(persistable(['client', 'u2', 'today'], 'success', 'u1')).toBe(false);
    expect(persistable(['client', 'u1', 'today'], 'success', null)).toBe(false);
    expect(persistable(['coach', 'roster'], 'success', 'u1')).toBe(false);
  });
});

describe('the saved cache', () => {
  it('puts the user id in client keys', () => {
    signIn('u1');
    expect(clientKey('today', '2026-11-03')).toEqual(['client', 'u1', 'today', '2026-11-03']);
  });

  it('is kept per account, and nothing is saved or restored when signed out', async () => {
    signIn('u1');
    await perUserStorage.setItem('grw-query-cache', 'one');
    expect(await get('grw-query-cache:u1')).toBe('one');
    expect(await perUserStorage.getItem('grw-query-cache')).toBe('one');

    signIn('u2'); // the first session ended without sign-out; someone else signs in
    expect(await perUserStorage.getItem('grw-query-cache')).toBeNull();

    localStorage.clear();
    await set('grw-query-cache:', 'stray');
    expect(await perUserStorage.getItem('grw-query-cache')).toBeNull();
    await perUserStorage.setItem('grw-query-cache', 'nobody');
    await perUserStorage.removeItem('grw-query-cache');
    expect(await get('grw-query-cache:u1')).toBe('one');

    signIn('u1');
    await perUserStorage.removeItem('grw-query-cache');
    expect(await get('grw-query-cache:u1')).toBeUndefined();
  });
});
