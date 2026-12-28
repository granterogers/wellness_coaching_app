import { useSyncExternalStore } from 'react';

const subscribe = (changed: () => void) => {
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  return () => {
    window.removeEventListener('online', changed);
    window.removeEventListener('offline', changed);
  };
};

/**
 * True while the device says it has no connection. A screen never loaded here uses it to say so at
 * once: the read's own retries (supabase-js tries a read up to three more times) would otherwise
 * keep a placeholder up for several seconds before the query pauses for the connection.
 */
export function useOffline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => !navigator.onLine,
    () => false,
  );
}

/**
 * A read with nothing to show yet that waits for the connection: paused by the query client, or
 * still trying while the device is offline.
 */
export function waitingForConnection(query: { fetchStatus: string }, offline: boolean): boolean {
  return query.fetchStatus === 'paused' || (offline && query.fetchStatus === 'fetching');
}
