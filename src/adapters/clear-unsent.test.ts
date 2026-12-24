import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get, keys, set } from 'idb-keyval';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ AUTH_STORAGE_KEY: 'grw-auth', supabase: vi.fn() }));

const { clearLocalData } = await import('./auth');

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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('clearLocalData, keeping what is not yet sent', () => {
  it('keeps each account’s unsent writes and voice notes, and drops everything else', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('caches', { keys: () => Promise.resolve([]), delete: () => Promise.resolve(true) });
    localStorage.setItem('grw-auth', JSON.stringify({ refresh_token: 'r', user: { id: 'u1' } }));
    await set('grw-queue:u1', [{ client_generated_id: '1' }]);
    await set('grw-voice:u1', [{ id: 'v1' }]);
    await set('grw-voice-audio:u1:v1', 'audio');
    await set('grw-query-cache:u1', { clientState: {} });
    await set('queued-write', 'other');
    (await openDb('tanstack-query')).close();

    await clearLocalData({ keepUnsent: true });

    expect(localStorage.length).toBe(0);
    expect((await keys()).sort()).toEqual(['grw-queue:u1', 'grw-voice-audio:u1:v1', 'grw-voice:u1']);
    expect(await get('grw-queue:u1')).toEqual([{ client_generated_id: '1' }]);
    const names = (await indexedDB.databases()).map((d) => d.name);
    expect(names).not.toContain('tanstack-query');
  });
});
