import { startTransition } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { readyWithin } from './i18n';
import './styles/app.css';
import { router } from '@/app/router';
import { registerServiceWorker } from '@/app/sw-register';
import { fullLoadWhenStale } from '@/app/update';
import { AppTree } from '@/app/AppTree';
import { adopting, arrival, discard, DRAWN_ATTR, replayTyping, routerReady, sendHeld } from '@/app/drawn';
import { activateMembership, hasLocalSession } from '@/adapters/auth';
import { onSynced, startReplaying } from '@/adapters/queue';
import { sendWrite } from '@/adapters/sync';
import { queryClient } from '@/app/queryClient';
import { restorePreferences } from '@/app/preferences';
import { installPress } from '@/ui/press';
import { appReady, expectQuote, localDay, OPENED_KEY, QUOTE_DAY_KEY, quoteDue } from '@/app/launch';
import { isStandalone } from '@/client/platform';
import { onboardedHere } from '@/client/onboarding/data';
import { keepInstallOfferWhile } from '@/client/installPrompt';

// The language and theme this device last used, before the first paint.
restorePreferences();
// Every tappable thing answers the finger's first contact (src/ui/press.ts).
installPress();
// Onboarding's install step has its own button; afterwards the browser offers to install its own way.
keepInstallOfferWhile(() => !onboardedHere());

// The quote of the day (src/app/launch.ts): the installed app's first open of a day.
function due(): boolean {
  try {
    const reopened = sessionStorage.getItem(OPENED_KEY) !== null;
    sessionStorage.setItem(OPENED_KEY, '1');
    // Only the installed app shows it, so a browser tab never asks for the date: the first date in
    // Swedish form costs the main thread ~10 ms on a laptop (its locale data), before the first
    // screen.
    const standalone = isStandalone();
    if (!standalone) return false;
    return quoteDue({
      standalone,
      onboarded: onboardedHere(),
      path: location.pathname,
      reopened,
      lastQuoteDay: localStorage.getItem(QUOTE_DAY_KEY),
      today: localDay(),
    });
  } catch {
    return false;
  }
}
if (due()) {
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

// Sign-in may arrive drawn (src/app/drawn.ts, DECISIONS 2026-12-29): adopted in place where the
// saved-theme script found it right for this device, otherwise emptied and drawn as any other page.
const arrived = arrival(root);
if (arrived === 'discard') discard(root);
if (arrived === 'adopt') adopting(root);

// After the first language is ready: at once in English, after its small chunk in Spanish (the
// launch screen covers the wait). If that chunk can't load, English renders instead.
const render = () => {
  if (arrived === 'adopt') {
    // Once sign-in's code is in (the router's fallback isn't the page drawn), the app takes the page
    // over as it stands: nothing is redrawn, and nothing that has started moving starts again. As a
    // transition, in short slices: the page is already there to read and type into, so taking it
    // over never holds the main thread for long.
    void routerReady(router).then(() => {
      startTransition(() => {
        hydrateRoot(
          root,
          <AppTree
            onReady={() => {
              replayTyping(root);
              root.removeAttribute(DRAWN_ATTR);
              sendHeld(root);
              appReady();
            }}
          >
            <RouterProvider router={router} />
          </AppTree>,
        );
      });
    });
    return;
  }
  createRoot(root).render(
    <AppTree>
      <RouterProvider router={router} />
    </AppTree>,
  );
};
// A stalled Spanish chunk mustn't hold the screen past the launch: after 3 s, render in English and
// let Spanish replace it as it lands.
void readyWithin(3000).then(render, render);

// The launch screen leaves once the first real screen has been painted: on the client's side,
// something in #root that isn't the "Just a moment…" placeholder; on the coach's pages (no launch
// look of their own), whatever comes first. It never stays past 8 s, whatever happens.
const anyScreen = /^\/(coach|styleguide)(\/|$)/.test(location.pathname);
const shown = new MutationObserver(() => {
  if (!root.firstElementChild || (!anyScreen && root.querySelector('.app-loading'))) return;
  shown.disconnect();
  requestAnimationFrame(() => {
    requestAnimationFrame(appReady);
  });
});
shown.observe(root, { childList: true, subtree: true });
setTimeout(appReady, 8000);

registerServiceWorker((path) => void router.navigate(path));
fullLoadWhenStale(router);

// Writes saved on this device go out when the app opens, comes back online or is visible again
// (with nobody signed in this does nothing, and a sign-in later in this page load is covered);
// once some have, the client's screens refetch to show the server's view.
startReplaying((write, userId) => sendWrite(write, userId));
onSynced(() => void queryClient.invalidateQueries({ queryKey: ['client'] }));
// Voice notes saved on this device go up the same way, each once it lands removed from the device.
// (The outbox loads after the first screen: nothing on it is needed to show one.)
void import('@/adapters/voiceOutbox').then((m) => {
  m.startSendingVoiceNotes();
});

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
