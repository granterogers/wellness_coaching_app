import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import './i18n';
import './styles/app.css';
import { router } from '@/app/routes';
import { registerServiceWorker } from '@/app/sw-register';
import { activateMembership, hasLocalSession } from '@/adapters/auth';
import { onSynced, startReplaying } from '@/adapters/queue';
import { startSendingVoiceNotes } from '@/adapters/voiceOutbox';
import { sendWrite } from '@/adapters/sync';
import { persistOptions, queryClient } from '@/app/queryClient';
import { restorePreferences } from '@/app/preferences';

// The language and theme this device last used, before the first paint.
restorePreferences();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

// The saved screens show at once, then load afresh: the copy on disk is written a moment after each
// change, so an app closed straight after a sync can hold a slightly older Today than the server.
const refreshRestored = () => void queryClient.invalidateQueries({ queryKey: ['client'] });

createRoot(root).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
      onSuccess={refreshRestored}
    >
      <RouterProvider router={router} />
    </PersistQueryClientProvider>
  </StrictMode>,
);

registerServiceWorker();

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
