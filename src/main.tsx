import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import './i18n';
import './styles/app.css';
import { router } from '@/app/routes';
import { registerServiceWorker } from '@/app/sw-register';
import { fullLoadWhenStale } from '@/app/update';
import { UpdatePrompt } from '@/app/UpdatePrompt';
import { activateMembership, hasLocalSession } from '@/adapters/auth';
import { onSynced, startReplaying } from '@/adapters/queue';
import { startSendingVoiceNotes } from '@/adapters/voiceOutbox';
import { sendWrite } from '@/adapters/sync';
import { persistOptions, queryClient } from '@/app/queryClient';
import { restorePreferences } from '@/app/preferences';
import { installPress } from '@/ui/press';
import { appReady, expectQuote, localDay, QUOTE_DAY_KEY } from '@/app/launch';
import { isStandalone } from '@/client/platform';
import { onboardedHere } from '@/client/onboarding/data';

// The language and theme this device last used, before the first paint.
restorePreferences();
// Every tappable thing answers the finger's first contact (src/ui/press.ts).
installPress();

// The quote of the day (src/app/launch.ts): in the installed app, for a client who is through
// onboarding, opening on one of the tabs, once a day.
function quoteDue(): boolean {
  try {
    return (
      isStandalone() &&
      onboardedHere() &&
      /^\/(today|week|sessions|me)?\/?$/.test(location.pathname) &&
      localStorage.getItem(QUOTE_DAY_KEY) !== localDay()
    );
  } catch {
    return false;
  }
}
if (quoteDue()) {
  expectQuote();
  void import('@/app/launchQuote').then(
    (m) => {
      m.showTodaysQuote();
    },
    () => undefined,
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(
  <StrictMode>
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <RouterProvider router={router} />
      <UpdatePrompt />
    </PersistQueryClientProvider>
  </StrictMode>,
);

// The launch screen leaves once the first screen has been painted (and never stays past a few
// seconds, whatever happens).
function whenPainted() {
  requestAnimationFrame(() => {
    requestAnimationFrame(appReady);
  });
}
if (router.state.initialized) whenPainted();
else {
  const stop = router.subscribe((state) => {
    if (!state.initialized) return;
    stop();
    whenPainted();
  });
}
setTimeout(appReady, 8000);

registerServiceWorker((path) => void router.navigate(path));
fullLoadWhenStale(router);

// Writes saved on this device go out when the app opens, comes back online or is visible again
// (with nobody signed in this does nothing, and a sign-in later in this page load is covered);
// once some have, the client's screens refetch to show the server's view.
startReplaying((write, userId) => sendWrite(write, userId));
onSynced(() => void queryClient.invalidateQueries({ queryKey: ['client'] }));
// Voice notes saved on this device go up the same way, each once it lands removed from the device.
startSendingVoiceNotes();

// A client whose activation hasn't gone through yet (offline, a slow network, an invite re-sent
// after a withdrawal) is activated on a later start, when back online, or back in the foreground.
// Once their link is accepted these are no-ops that make no request.
function retryActivation() {
  if (hasLocalSession()) void activateMembership();
}
retryActivation();
addEventListener('online', retryActivation);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') retryActivation();
});
