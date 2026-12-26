/**
 * Keeps the screen on while a timer or recording runs (DECISIONS 2026-12-26), where the browser
 * offers a screen wake lock; elsewhere nothing. The browser lets go when the page is hidden, so it
 * is asked again when the page comes back while still wanted.
 */
interface Sentinel {
  release(): Promise<void>;
}
interface WakeEnv {
  navigator?: { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } } | undefined;
  document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> | undefined;
}

/** Holds the screen awake until the returned function is called. Never throws. */
export function holdScreen(env: WakeEnv = globalThis): () => void {
  const lock = env.navigator?.wakeLock;
  if (!lock) return () => undefined;
  let held: Sentinel | null = null;
  let wanted = true;
  const ask = () => {
    lock.request('screen').then(
      (s) => {
        if (wanted) held = s;
        else void s.release().catch(() => undefined);
      },
      () => undefined, // refused (battery saver, no gesture): the screen may dim, nothing breaks
    );
  };
  const onVisible = () => {
    if (wanted && env.document?.visibilityState === 'visible') ask();
  };
  ask();
  env.document?.addEventListener('visibilitychange', onVisible);
  return () => {
    wanted = false;
    env.document?.removeEventListener('visibilitychange', onVisible);
    if (held) void held.release().catch(() => undefined);
    held = null;
  };
}
