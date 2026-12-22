import { describe, expect, it, vi } from 'vitest';
import {
  isPushRenewed,
  onSubscriptionChange,
  PUSH_RENEWED,
  renewedFrom,
  renewPushSubscription,
  vapidKeyBytes,
} from './push';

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

  it("prefers the app's own key, so a rotated key is picked up", async () => {
    const subscribe = vi.fn(() => Promise.resolve({}));
    const appKey = new Uint8Array([4, 9]).buffer;
    expect(
      await renewPushSubscription({ subscribe }, { options: { applicationServerKey: key } }, null, appKey),
    ).toBe(true);
    expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: appKey });
    // With no old subscription at all, the app's key is enough.
    expect(await renewPushSubscription({ subscribe }, null, null, appKey)).toBe(true);
  });

  it('reads the replaced address from the message, only an https one', () => {
    expect(renewedFrom({ type: PUSH_RENEWED, old: 'https://push.example/a' })).toBe('https://push.example/a');
    expect(renewedFrom({ type: PUSH_RENEWED, old: null })).toBeNull();
    expect(renewedFrom({ type: PUSH_RENEWED, old: 'javascript:alert(1)' })).toBeNull();
    expect(renewedFrom({ type: 'other', old: 'https://push.example/a' })).toBeNull();
  });

  it('turns a public key into its 65 bytes, and refuses anything else', () => {
    const text = 'BJcAdNKqtZL1HRPXH_LmMSVlIPrl5h0yHsMNTMWZR_7epw1GXgEOw5PzfcbdlcjIiWZR1ya8YEI1fA6M8-_Av9o';
    const bytes = vapidKeyBytes(text);
    expect(bytes?.byteLength).toBe(65);
    expect(new Uint8Array(bytes ?? new ArrayBuffer(0))[0]).toBe(4);
    expect(vapidKeyBytes(undefined)).toBeNull();
    expect(vapidKeyBytes('')).toBeNull();
    expect(vapidKeyBytes(text.slice(1))).toBeNull();
  });
});

describe("the service worker's answer to pushsubscriptionchange", () => {
  const appKey = new Uint8Array([4, 9]).buffer;

  it('renews, then tells every window, naming the address replaced', async () => {
    const subscribe = vi.fn(() => Promise.resolve({}));
    const a = { postMessage: vi.fn() };
    const b = { postMessage: vi.fn() };
    const windows = vi.fn(() => Promise.resolve([a, b]));
    await onSubscriptionChange(
      { manager: { subscribe }, windows },
      { endpoint: 'https://push.example/old', options: { applicationServerKey: null } },
      null,
      appKey,
    );
    expect(subscribe).toHaveBeenCalledTimes(1);
    for (const w of [a, b])
      expect(w.postMessage).toHaveBeenCalledWith({ type: PUSH_RENEWED, old: 'https://push.example/old' });
  });

  it('tells nobody when there is nothing to save', async () => {
    const subscribe = vi.fn(() => Promise.reject(new Error('NotAllowedError')));
    const a = { postMessage: vi.fn() };
    const windows = vi.fn(() => Promise.resolve([a]));
    await onSubscriptionChange({ manager: { subscribe }, windows }, null, null, appKey);
    await onSubscriptionChange({ manager: { subscribe }, windows }, null, null, null);
    expect(a.postMessage).not.toHaveBeenCalled();
    expect(windows).not.toHaveBeenCalled();
  });

  it('a renewal the browser made itself is passed on, with no old address when it gave none', async () => {
    const subscribe = vi.fn(() => Promise.resolve({}));
    const a = { postMessage: vi.fn() };
    await onSubscriptionChange(
      { manager: { subscribe }, windows: () => Promise.resolve([a]) },
      null,
      {},
      null,
    );
    expect(subscribe).not.toHaveBeenCalled();
    expect(a.postMessage).toHaveBeenCalledWith({ type: PUSH_RENEWED, old: null });
  });
});
