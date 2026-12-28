import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOffline, waitingForConnection } from './useOffline';

describe('waitingForConnection', () => {
  it('is a read paused for the connection, or one still trying while offline', () => {
    expect(waitingForConnection({ fetchStatus: 'paused' }, false)).toBe(true);
    expect(waitingForConnection({ fetchStatus: 'paused' }, true)).toBe(true);
    expect(waitingForConnection({ fetchStatus: 'fetching' }, true)).toBe(true);
  });

  it('is not a read on its way while online, nor one that has stopped', () => {
    expect(waitingForConnection({ fetchStatus: 'fetching' }, false)).toBe(false);
    expect(waitingForConnection({ fetchStatus: 'idle' }, true)).toBe(false);
    expect(waitingForConnection({ fetchStatus: 'idle' }, false)).toBe(false);
  });
});

describe('useOffline', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('follows the device’s connection', () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const { result } = renderHook(() => useOffline());
    expect(result.current).toBe(false);
    onLine.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current).toBe(true);
    onLine.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current).toBe(false);
  });
});
