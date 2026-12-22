import { afterEach, describe, expect, it, vi } from 'vitest';
import { TAKEOVER_MS, takeOver, tookOver } from './update';

describe('taking over with the new version', () => {
  afterEach(() => {
    tookOver();
    vi.useRealTimers();
  });

  it('asks the waiting version to take over at once, and reloads if it hasn’t in time', () => {
    vi.useFakeTimers();
    const skip = vi.fn();
    const reload = vi.fn();
    takeOver(skip, reload);
    expect(skip).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(TAKEOVER_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('doesn’t reload again once the new version took over', () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    takeOver(vi.fn(), reload);
    vi.advanceTimersByTime(TAKEOVER_MS - 500);
    tookOver();
    vi.advanceTimersByTime(TAKEOVER_MS * 2);
    expect(reload).not.toHaveBeenCalled();
  });

  it('a second tap (a newer version, say) leaves one fallback, counted from that tap', () => {
    vi.useFakeTimers();
    const first = vi.fn();
    const second = vi.fn();
    takeOver(vi.fn(), first);
    vi.advanceTimersByTime(TAKEOVER_MS - 500);
    takeOver(vi.fn(), second);
    vi.advanceTimersByTime(TAKEOVER_MS - 1);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
