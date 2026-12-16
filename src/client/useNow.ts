import { useCallback, useEffect, useState } from 'react';

/** How often a screen checks whether the client's day has turned over (and the greeting). */
export const CLOCK_MS = 30_000;

/**
 * The current time, updated every CLOCK_MS and whenever the app becomes visible again, with a way
 * to update it at once.
 */
export function useNow(): [Date, () => void] {
  const [now, setNow] = useState(() => new Date());
  const update = useCallback(() => {
    setNow(new Date());
  }, []);
  useEffect(() => {
    const timer = setInterval(update, CLOCK_MS);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [update]);
  return [now, update];
}
