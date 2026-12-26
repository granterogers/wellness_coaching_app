import { describe, expect, it, vi } from 'vitest';
import { holdScreen } from './wakeLock';

const flush = () => new Promise((r) => setTimeout(r, 0));

function env() {
  const sentinels: { release: ReturnType<typeof vi.fn> }[] = [];
  const pending: ((s: { release: () => Promise<void> }) => void)[] = [];
  const request = vi.fn(
    () =>
      new Promise<{ release: () => Promise<void> }>((resolve) => {
        pending.push(resolve);
      }),
  );
  const grant = () => {
    const s = { release: vi.fn(() => Promise.resolve()) };
    sentinels.push(s);
    pending.shift()?.(s);
  };
  const shown: { visibilityState: DocumentVisibilityState } = { visibilityState: 'visible' };
  const doc = Object.assign(new EventTarget(), shown);
  return { request, grant, sentinels, doc, wake: { navigator: { wakeLock: { request } }, document: doc } };
}

describe('holdScreen', () => {
  it('asks for a screen lock and lets it go when done', async () => {
    const e = env();
    const release = holdScreen(e.wake);
    expect(e.request).toHaveBeenCalledWith('screen');
    e.grant();
    await flush();
    release();
    expect(e.sentinels[0]?.release).toHaveBeenCalledOnce();
  });

  it('asks again when the page comes back, and stops listening once let go', async () => {
    const e = env();
    const release = holdScreen(e.wake);
    e.grant();
    await flush();
    e.doc.visibilityState = 'hidden';
    e.doc.dispatchEvent(new Event('visibilitychange'));
    expect(e.request).toHaveBeenCalledOnce();
    e.doc.visibilityState = 'visible';
    e.doc.dispatchEvent(new Event('visibilitychange'));
    expect(e.request).toHaveBeenCalledTimes(2);
    release();
    e.doc.dispatchEvent(new Event('visibilitychange'));
    expect(e.request).toHaveBeenCalledTimes(2);
  });

  it('lets go of a lock that arrives after it was no longer wanted', async () => {
    const e = env();
    const release = holdScreen(e.wake);
    release();
    e.grant();
    await flush();
    expect(e.sentinels[0]?.release).toHaveBeenCalledOnce();
  });

  it('does nothing where there is no wake lock, and never throws when refused', async () => {
    expect(() => {
      holdScreen({ navigator: {}, document: undefined })();
    }).not.toThrow();
    const refused = vi.fn(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    const release = holdScreen({ navigator: { wakeLock: { request: refused } }, document: undefined });
    await flush();
    expect(() => {
      release();
    }).not.toThrow();
  });
});
