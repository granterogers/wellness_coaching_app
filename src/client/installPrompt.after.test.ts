import { expect, it, vi } from 'vitest';
import { canOfferInstall, keepInstallOfferWhile } from './installPrompt';

// Its own file (its own page), so no other test's copy of the module is listening on this window.
it('leaves the browser its own bar once the app has no use for the offer', () => {
  keepInstallOfferWhile(() => false);
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: string }>;
  };
  event.prompt = vi.fn(() => Promise.resolve());
  event.userChoice = Promise.resolve({ outcome: 'accepted' });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  expect(canOfferInstall()).toBe(true);
});
