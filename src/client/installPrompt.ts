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
// Whether the app still has a use for the offer (main.tsx: until onboarding is done on this device).
let wanted: () => boolean = () => true;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Onboarding's step shows its own button, so the browser's mini bar stays away there; once
    // onboarding is done here, the browser offers it its own way, as before.
    if (wanted()) event.preventDefault();
    offer = event as InstallPromptEvent;
    tell();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    offer = null;
    tell();
  });
}

/** Says whether the app will show its own install button, so the browser should hold its own. */
export function keepInstallOfferWhile(test: () => boolean): void {
  wanted = test;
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
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    return outcome;
  } catch {
    return 'unavailable';
  } finally {
    // Used once. Told only now, so the button that was tapped stays (and keeps the focus) until the
    // dialog has gone.
    if (offer === event) offer = null;
    tell();
  }
}
