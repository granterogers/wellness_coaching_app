import { beforeEach, describe, expect, it, vi } from 'vitest';

// The module keeps whether Refresh was tapped in this window: a fresh copy for each test.
let update: typeof import('./update');
beforeEach(async () => {
  sessionStorage.clear();
  vi.resetModules();
  update = await import('./update');
});

describe('a new version taking control', () => {
  it('reloads the window where Refresh was tapped, once', () => {
    const reload = vi.fn();
    update.takeOver(vi.fn(), vi.fn());
    update.newVersionInControl(reload);
    update.newVersionInControl(reload);
    expect(reload).toHaveBeenCalledTimes(1);
    update.tookOver();
  });

  it('leaves any other window as it is, offering Refresh again, which reloads', () => {
    const reload = vi.fn();
    const ready = vi.fn();
    window.addEventListener(update.UPDATE_READY, ready);
    update.newVersionInControl(reload);
    window.removeEventListener(update.UPDATE_READY, ready);
    expect(reload).not.toHaveBeenCalled();
    expect(ready).toHaveBeenCalledTimes(1);
    update.pendingUpdate()?.();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('remembers a tap across the fallback reload (this tab only, briefly)', async () => {
    update.takeOver(vi.fn(), vi.fn());
    update.tookOver();
    // The page reloaded: a fresh module, the tap kept in this tab.
    vi.resetModules();
    const reloaded = await import('./update');
    const reload = vi.fn();
    reloaded.newVersionInControl(reload);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.length).toBe(0);
  });

  it('forgets a tap after half a minute', async () => {
    vi.useFakeTimers();
    update.takeOver(vi.fn(), vi.fn());
    update.tookOver();
    vi.advanceTimersByTime(30_000);
    vi.resetModules();
    const reloaded = await import('./update');
    const reload = vi.fn();
    reloaded.newVersionInControl(reload);
    vi.useRealTimers();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('a window left on the old code', () => {
  type State = { location: { key: string }; navigation: { location?: { pathname: string } } };
  function fakeRouter() {
    const listeners: ((s: State) => void)[] = [];
    return {
      state: { location: { key: 'a' }, navigation: {} } as State,
      subscribe(l: (s: State) => void) {
        listeners.push(l);
      },
      createHref: (to: { pathname: string }) => to.pathname,
      emit(s: State) {
        for (const l of listeners) l(s);
      },
    };
  }

  it('moves within the app as usual while it is current', () => {
    const router = fakeRouter();
    const assign = vi.fn();
    update.fullLoadWhenStale(router, assign);
    router.emit({ location: { key: 'a' }, navigation: { location: { pathname: '/week' } } });
    expect(assign).not.toHaveBeenCalled();
  });

  it('once a newer version controls it, its next move is a full page load', () => {
    const router = fakeRouter();
    const assign = vi.fn();
    update.fullLoadWhenStale(router, assign);
    update.newVersionInControl(vi.fn());
    // A screen still to load (navigation under way) …
    router.emit({ location: { key: 'a' }, navigation: { location: { pathname: '/week' } } });
    expect(assign).toHaveBeenLastCalledWith('/week');
    // … or one already in the app (the location changed).
    router.emit({ location: { key: 'b', pathname: '/today' } as State['location'], navigation: {} });
    expect(assign).toHaveBeenLastCalledWith('/today');
    // Re-renders of the same place do nothing.
    router.emit({ location: { key: 'b' }, navigation: {} });
    expect(assign).toHaveBeenCalledTimes(2);
  });
});
