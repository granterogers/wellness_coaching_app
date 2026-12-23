import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JUST_LIT_MS, useJustLit } from './useJustLit';

describe('useJustLit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is false for a point already done when it mounts, so nothing replays', () => {
    const { result } = renderHook(({ done }) => useJustLit(done), { initialProps: { done: true } });
    expect(result.current).toBe(false);
  });

  it('is true right after a tick, then settles once the bloom is over', () => {
    const { result, rerender } = renderHook(({ done }) => useJustLit(done), {
      initialProps: { done: false },
    });
    rerender({ done: true });
    expect(result.current).toBe(true);
    act(() => {
      vi.advanceTimersByTime(JUST_LIT_MS);
    });
    expect(result.current).toBe(false);
  });

  it('a tick taken back stops at once, and a tick again lights again', () => {
    const { result, rerender } = renderHook(({ done }) => useJustLit(done), {
      initialProps: { done: false },
    });
    rerender({ done: true });
    rerender({ done: false });
    expect(result.current).toBe(false);
    rerender({ done: true });
    expect(result.current).toBe(true);
  });
});
