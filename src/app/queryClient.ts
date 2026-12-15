import { QueryClient, type Query } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { del, get, set } from 'idb-keyval';
import { localUserId } from '@/adapters/auth';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One query client. The client's own screens ("client" query keys) are kept in IndexedDB, so an
 * installed app opened offline shows the last known Today (docs/ARCHITECTURE.md). Coach data is
 * never written to disk. The cache belongs to one account (the buster) and goes on sign-out with
 * every other local store.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, gcTime: WEEK_MS, networkMode: 'offlineFirst' },
  },
});

export const persistOptions = {
  persister: createAsyncStoragePersister({
    key: 'grw-query-cache',
    storage: {
      getItem: (key: string) => get<string>(key).then((v) => v ?? null),
      setItem: (key: string, value: string) => set(key, value),
      removeItem: (key: string) => del(key),
    },
  }),
  maxAge: WEEK_MS,
  buster: localUserId() ?? '',
  dehydrateOptions: { shouldDehydrateQuery: (q: Query) => persistable(q.queryKey, q.state.status) },
};

export function persistable(key: readonly unknown[], status: string): boolean {
  return status === 'success' && key[0] === 'client';
}
