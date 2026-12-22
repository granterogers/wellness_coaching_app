import { describe, expect, it, vi } from 'vitest';
import { isPushRenewed, PUSH_RENEWED, renewPushSubscription } from './push';

describe('renewing a push subscription', () => {
  const key = new Uint8Array([4, 1, 2]).buffer;

  it('leaves a renewed subscription to the windows to save', async () => {
    const subscribe = vi.fn(() => Promise.resolve({}));
    expect(await renewPushSubscription({ subscribe }, { options: { applicationServerKey: key } }, {})).toBe(
      true,
    );
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('replaces a dropped one with the same key, visible only', async () => {
    const subscribe = vi.fn(() => Promise.resolve({}));
    expect(await renewPushSubscription({ subscribe }, { options: { applicationServerKey: key } }, null)).toBe(
      true,
    );
    expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: key });
  });

  it('does nothing without the old key, and reports a refused subscribe', async () => {
    const subscribe = vi.fn(() => Promise.resolve({}));
    expect(await renewPushSubscription({ subscribe }, null, null)).toBe(false);
    expect(
      await renewPushSubscription({ subscribe }, { options: { applicationServerKey: null } }, undefined),
    ).toBe(false);
    expect(subscribe).not.toHaveBeenCalled();
    const refused = vi.fn(() => Promise.reject(new Error('NotAllowedError')));
    expect(
      await renewPushSubscription({ subscribe: refused }, { options: { applicationServerKey: key } }, null),
    ).toBe(false);
  });

  it('knows its own message', () => {
    expect(isPushRenewed({ type: PUSH_RENEWED })).toBe(true);
    expect(isPushRenewed({ type: 'other' })).toBe(false);
    expect(isPushRenewed(null)).toBe(false);
    expect(isPushRenewed('gr:push-renewed')).toBe(false);
  });
});
