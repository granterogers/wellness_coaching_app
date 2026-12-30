import {
  addTransitionType,
  lazy,
  startTransition,
  Suspense,
  useEffect,
  useState,
  ViewTransition,
} from 'react';
import { localUserId } from '@/adapters/auth';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { syncPreferences } from '@/app/preferences';
import { UiGlyph, type UiGlyphName } from '@/ui/Glyph';
import { Loading } from '@/app/Loading';
import { useMe } from './me/data';
import { loadCalendarFeed } from './calendar/load';
import { useOnboarding } from './onboarding/data';
import { prefetchTab, preloadTabs, tabCodeReady, tabDataReady } from './tabs';
import { webHaptics } from '@/adapters/haptics';
import { coachingClosed } from '@/shared/coaching';
import { useCoaching, useUnreadMessages } from './coaching/data';

// Only a client whose coaching has ended needs it, so it stays out of the first load.
const CoachingEnded = lazy(() => import('./CoachingEnded').then((m) => ({ default: m.CoachingEnded })));

/**
 * Today · Week · Progress · Sessions · Me (DECISIONS 2026-12-30): the client's own time zooms out
 * from the left (a day, its week, the months behind it), then their coach and their account.
 */
const TABS: { path: string; key: 'today' | 'week' | 'progress' | 'sessions' | 'me'; glyph: UiGlyphName }[] = [
  { path: '/today', key: 'today', glyph: 'today' },
  { path: '/week', key: 'week', glyph: 'week' },
  { path: '/progress', key: 'progress', glyph: 'progress' },
  { path: '/sessions', key: 'sessions', glyph: 'sessions' },
  { path: '/me', key: 'me', glyph: 'me' },
];

/** A view transition's class for the screen, by the type a tap on a tab gives it; none otherwise. */
const TAB_SLIDE = { 'tab-forward': 'tab-forward', 'tab-back': 'tab-back', default: 'none' };

/** How long a client screen waits to learn whether onboarding comes first. */
const GATE_WAIT_MS = 2000;

/** The client app: one screen at a time above the bottom tabs Today · Week · Progress · Sessions · Me (brief §8). */
export function ClientShell() {
  const { t } = useTranslation();
  usePreferences();
  const onboarding = useOnboarding();
  const coaching = useCoaching();
  const refreshing = useMe().isFetching;
  const unread = useUnreadMessages();
  const { pathname } = useLocation();
  const current = TABS.findIndex((tab) => pathname.startsWith(tab.path));
  const navigate = useNavigate();
  // Once the screens are showing, a later reload (a retry while offline) never hides them again.
  // The screens wait (briefly, as for onboarding) until it's known that coaching is open: a client
  // whose coaching has ended never sees the app flash up, nor starts its reads.
  const [open, setOpen] = useState(false);
  if (!open && coaching !== 'loading' && (onboarding === 'done' || onboarding === 'unknown')) setOpen(true);
  const closed = coachingClosed(coaching);
  useEffect(() => {
    if (open && !closed) preloadTabs();
  }, [open, closed]);
  // Once known to be done this session, a later change (consent given in Me) waits for next time.
  // A saved answer counts only once the server's has replaced it (consent given on another device).
  const [settled, setSettled] = useState(false);
  if (!settled && onboarding === 'done' && !refreshing) setSettled(true);
  // A slow answer (the client library retries a failed request for a while) never holds the app
  // for long: it opens, and moves to onboarding if the answer, when it comes, says so.
  useEffect(() => {
    if (open) return;
    const id = setTimeout(() => {
      setOpen(true);
    }, GATE_WAIT_MS);
    return () => {
      clearTimeout(id);
    };
  }, [open]);
  // With reminders allowed here, the browser's subscription is saved again (renewed, or another
  // account saved it in between).
  useEffect(() => {
    if (closed) return;
    // Loaded after the first screen: push code isn't needed to show it.
    void import('@/adapters/push').then((push) => push.syncPush(localUserId())).catch(() => undefined);
    // The browser renewed the subscription while the app is open: save the new one now.
    const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    const onMessage = (event: MessageEvent<unknown>) => {
      void import('@/adapters/push')
        .then((push) => push.resyncIfRenewed(event.data, localUserId()))
        .catch(() => undefined);
    };
    sw?.addEventListener('message', onMessage);
    return () => {
      sw?.removeEventListener('message', onMessage);
    };
  }, [closed]);
  // Me's calendar section, so Me finds it ready: after the page has loaded, so the first screen
  // doesn't wait for it.
  useEffect(() => {
    if (closed) return;
    const preload = () => void loadCalendarFeed();
    if (document.readyState === 'complete') {
      preload();
      return;
    }
    window.addEventListener('load', preload, { once: true });
    return () => {
      window.removeEventListener('load', preload);
    };
  }, [closed]);
  // Coaching has ended (or the invite was withdrawn): the app gives way to the farewell, whatever
  // the address. The database already refuses anything new; this is what the client sees.
  if (closed) {
    return (
      <Suspense fallback={<Loading />}>
        <CoachingEnded state={coaching === 'ended' ? 'ended' : 'withdrawn'} />
      </Suspense>
    );
  }
  // A client who hasn't onboarded goes there first; can't tell (offline): the app opens anyway.
  if (
    !settled &&
    coaching !== 'loading' &&
    onboarding !== 'done' &&
    onboarding !== 'unknown' &&
    onboarding !== 'loading'
  ) {
    return <Navigate to="/welcome" replace />;
  }
  if (!open) return <Loading />;
  return (
    <div className="client-shell">
      {/* A tab slides in from its side where the browser has view transitions; elsewhere the
          screen's own entrance plays. The Suspense stays mounted across tabs: opening a tab's
          address directly waits for its code here, while a tap keeps the last screen until the
          new one's code is there (the tap waits for it). */}
      <Suspense fallback={<Loading />}>
        <ViewTransition key={pathname} name="tab-screen" default="none" share={TAB_SLIDE}>
          <div className="client-screen">
            <Outlet />
          </div>
        </ViewTransition>
      </Suspense>
      <nav className="tabbar" aria-label={t('tabs.label')}>
        {TABS.map((tab) => (
          <NavLink
            key={tab.key}
            to={tab.path}
            className="tab"
            onPointerDown={() => {
              if (TABS.indexOf(tab) !== current) prefetchTab(tab.path);
            }}
            onClick={(event) => {
              const to = TABS.indexOf(tab);
              if (to === current) return;
              webHaptics.select();
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                return;
              // The tap names the way the tab slides in (a transition type): one view transition,
              // with that class, and nothing else on the screen ever slides (app.css, "Tab changes").
              event.preventDefault();
              const type = current >= 0 && to < current ? 'tab-back' : 'tab-forward';
              // The tab's code (usually already loaded while idle) and data (fetched from the press,
              // or a short wait) come first, so the screen renders in one commit, whole rather than
              // as a skeleton.
              // After an await React no longer counts what follows as the same transition, so the
              // navigation starts its own, with the type named again.
              startTransition(async () => {
                addTransitionType(type);
                await Promise.all([tabCodeReady(tab.path), tabDataReady(tab.path)]);
                startTransition(async () => {
                  addTransitionType(type);
                  await navigate(tab.path);
                });
              });
            }}
          >
            <UiGlyph name={tab.glyph} />
            <span>{t(`tabs.${tab.key}`)}</span>
            {/* A message from the coach waits unread (DECISIONS 2026-12-30): a dot, only then. */}
            {tab.key === 'sessions' && unread > 0 && (
              <>
                <span className="tab-dot" aria-hidden="true" />
                <span className="sr-only">{t('tabs.unread')}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

/** The client's language and theme, as saved on their account, on every screen (and this device). */
export function usePreferences() {
  const { data, dataUpdatedAt } = useMe();
  const locale = data?.locale;
  const theme = data?.theme;
  useEffect(() => {
    if (locale && theme) syncPreferences({ locale, theme }, dataUpdatedAt);
  }, [locale, theme, dataUpdatedAt]);
}
