import { QueryClient, type Query } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { del, get, set } from 'idb-keyval';
import { localUserId } from '@/adapters/auth';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One query client. The client's own screens are kept in IndexedDB, so an installed app opened
 * offline shows the last known Today (docs/ARCHITECTURE.md). Coach data is never written to disk.
 *
 * Everything is per account: client query keys carry the user id (`clientKey`), only the signed-in
 * account's queries are saved, and they are saved under that account's own key. So a session
 * that ends without sign-out (revoked elsewhere) never shows its data to the next person to sign
 * in on the device. Sign-out also clears every local store.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, gcTime: WEEK_MS, networkMode: 'offlineFirst' },
  },
});

/** The key for one of the signed-in client's queries: `['client', userId, ...parts]`. */
export function clientKey(...parts: unknown[]): unknown[] {
  return ['client', localUserId(), ...parts];
}

/** Saved under `grw-query-cache:<user id>`, and nothing saved or restored with nobody signed in. */
export const perUserStorage = {
  getItem: (key: string) => {
    const userId = localUserId();
    return userId ? get<string>(`${key}:${userId}`).then((v) => v ?? null) : Promise.resolve(null);
  },
  setItem: async (key: string, value: string) => {
    const userId = localUserId();
    if (userId) await set(`${key}:${userId}`, value);
  },
  removeItem: async (key: string) => {
    const userId = localUserId();
    if (userId) await del(`${key}:${userId}`);
  },
};

export const persistOptions = {
  // Written straight after each change (the default waits a second), so an app closed just after
  // a sync reopens on what it last showed, not a copy from before the sync.
  persister: createAsyncStoragePersister({
    key: 'grw-query-cache',
    storage: perUserStorage,
    throttleTime: 0,
  }),
  maxAge: WEEK_MS,
  dehydrateOptions: {
    shouldDehydrateQuery: (q: Query) => persistable(q.queryKey, q.state.status, localUserId()),
  },
};

/** Only the signed-in client's own answered queries are written to disk. */
export function persistable(key: readonly unknown[], status: string, userId: string | null): boolean {
  return status === 'success' && userId !== null && key[0] === 'client' && key[1] === userId;
}
