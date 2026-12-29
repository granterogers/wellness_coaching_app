import { describe, expect, it, vi } from 'vitest';

function fakeOffer(outcome: 'accepted' | 'dismissed') {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: string }>;
  };
  event.prompt = vi.fn(() => Promise.resolve());
  event.userChoice = Promise.resolve({ outcome });
  return event;
}

describe('the browser’s install offer', () => {
  it('is kept from the start, keeps the browser’s own bar away, and is used once', async () => {
    vi.resetModules();
    const install = await import('./installPrompt');
    const heard = vi.fn();
    const stop = install.onInstallChange(heard);
    expect(install.canOfferInstall()).toBe(false);
    expect(await install.offerInstall()).toBe('unavailable');

    const event = fakeOffer('accepted');
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(install.canOfferInstall()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);

    expect(await install.offerInstall()).toBe('accepted');
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(install.canOfferInstall()).toBe(false);
    expect(await install.offerInstall()).toBe('unavailable');
    stop();
  });

  it('says when the app was installed from the browser’s own menu', async () => {
    vi.resetModules();
    const install = await import('./installPrompt');
    const heard = vi.fn();
    const stop = install.onInstallChange(heard);
    window.dispatchEvent(fakeOffer('dismissed'));
    expect(install.wasInstalled()).toBe(false);
    window.dispatchEvent(new Event('appinstalled'));
    expect(install.wasInstalled()).toBe(true);
    expect(install.canOfferInstall()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
  });

  it('keeps the offer until the dialog has gone', async () => {
    vi.resetModules();
    const install = await import('./installPrompt');
    const heard = vi.fn();
    const stop = install.onInstallChange(heard);
    window.dispatchEvent(fakeOffer('dismissed'));
    const shown = install.offerInstall();
    expect(install.canOfferInstall()).toBe(true);
    expect(await shown).toBe('dismissed');
    expect(install.canOfferInstall()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
  });

  it('a dialog that fails counts as unavailable', async () => {
    vi.resetModules();
    const install = await import('./installPrompt');
    const event = fakeOffer('accepted');
    event.prompt = () => Promise.reject(new Error('not from a tap'));
    window.dispatchEvent(event);
    expect(await install.offerInstall()).toBe('unavailable');
  });
});
