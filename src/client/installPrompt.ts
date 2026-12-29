/**
 * The browser's own install offer (Chrome, Edge, Samsung Internet; never Safari or Firefox). It
 * arrives once, early, often before onboarding's install step is on screen, so it is kept from the
 * app's first moment (main.tsx imports this module) until that step uses it.
 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // The step shows its own button, so the browser's mini bar stays away.
    event.preventDefault();
    offer = event as InstallPromptEvent;
    tell();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    offer = null;
    tell();
  });
}

/** Whether the browser will show its install dialog on a tap. */
export function canOfferInstall(): boolean {
  return offer !== null;
}

/** Whether the app was installed from this page since it opened. */
export function wasInstalled(): boolean {
  return installed;
}

/** Called when the offer arrives or the app is installed. Returns the unsubscribe. */
export function onInstallChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Shows the browser's install dialog (only from a tap). The offer can be used once. */
export async function offerInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const event = offer;
  if (!event) return 'unavailable';
  offer = null;
  tell();
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    return outcome;
  } catch {
    return 'unavailable';
  }
}
