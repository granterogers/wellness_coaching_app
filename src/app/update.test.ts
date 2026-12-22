import { afterEach, describe, expect, it, vi } from 'vitest';
import { TAKEOVER_MS, takeOver } from './update';

describe('taking over with the new version', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the waiting version to take over at once, and reloads if it hasn’t in time', () => {
    vi.useFakeTimers();
    const skip = vi.fn();
    const reload = vi.fn();
    takeOver(skip, reload);
    expect(skip).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TAKEOVER_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('gives the takeover a few seconds, no more', () => {
    expect(TAKEOVER_MS).toBeGreaterThanOrEqual(2000);
    expect(TAKEOVER_MS).toBeLessThanOrEqual(5000);
  });
});
