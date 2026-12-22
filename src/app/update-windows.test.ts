import { beforeEach, describe, expect, it, vi } from 'vitest';

// The module keeps whether Refresh was tapped in this window: a fresh copy for each test.
let update: typeof import('./update');
beforeEach(async () => {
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
});
