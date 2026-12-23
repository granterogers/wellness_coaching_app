import { useEffect, useState } from 'react';

/** How long a point counts as just lit: its bloom and ripple (`--dur-bloom`, `--dur-ripple`). */
export const JUST_LIT_MS = 1100;

/**
 * True for a moment after `done` turns true while mounted: a fresh tick, so the point blooms and
 * ripples (app.css, `[data-just-lit]`). A point already done when it mounts (opening Today, a tab
 * switch, a refetch) is not just lit, so nothing replays.
 */
export function useJustLit(done: boolean): boolean {
  const [previous, setPrevious] = useState(done);
  const [lit, setLit] = useState(false);
  if (done !== previous) {
    setPrevious(done);
    setLit(done);
  }
  useEffect(() => {
    if (!lit) return;
    const timer = setTimeout(() => {
      setLit(false);
    }, JUST_LIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [lit]);
  return lit;
}
