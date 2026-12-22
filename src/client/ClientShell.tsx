import { useEffect, useState } from 'react';
import { localUserId } from '@/adapters/auth';
import { Navigate, NavLink, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { syncPreferences } from '@/app/preferences';
import { UiGlyph, type UiGlyphName } from '@/ui/Glyph';
import { Loading } from '@/app/Loading';
import { useMe } from './me/data';
import { loadCalendarFeed } from './calendar/load';
import { useOnboarding } from './onboarding/data';
import { preloadTabs } from './tabs';

const TABS: { path: string; key: 'today' | 'week' | 'sessions' | 'me'; glyph: UiGlyphName }[] = [
  { path: '/today', key: 'today', glyph: 'today' },
  { path: '/week', key: 'week', glyph: 'week' },
  { path: '/sessions', key: 'sessions', glyph: 'sessions' },
  { path: '/me', key: 'me', glyph: 'me' },
];

/** How long a client screen waits to learn whether onboarding comes first. */
const GATE_WAIT_MS = 2000;

/** The client app: one screen at a time above the bottom tabs Today · Week · Sessions · Me (brief §8). */
export function ClientShell() {
  const { t } = useTranslation();
  usePreferences();
  const onboarding = useOnboarding();
  const refreshing = useMe().isFetching;
  // Once the screens are showing, a later reload (a retry while offline) never hides them again.
  const [open, setOpen] = useState(false);
  if (!open && (onboarding === 'done' || onboarding === 'unknown')) setOpen(true);
  useEffect(() => {
    if (open) preloadTabs();
  }, [open]);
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
  }, []);
  // Me's calendar section, so Me finds it ready: after the page has loaded, so the first screen
  // doesn't wait for it.
  useEffect(() => {
    const preload = () => void loadCalendarFeed();
    if (document.readyState === 'complete') {
      preload();
      return;
    }
    window.addEventListener('load', preload, { once: true });
    return () => {
      window.removeEventListener('load', preload);
    };
  }, []);
  // A client who hasn't onboarded goes there first; can't tell (offline): the app opens anyway.
  if (!settled && onboarding !== 'done' && onboarding !== 'unknown' && onboarding !== 'loading') {
    return <Navigate to="/welcome" replace />;
  }
  if (!open) return <Loading />;
  return (
    <div className="client-shell">
      <div className="client-screen">
        <Outlet />
      </div>
      <nav className="tabbar" aria-label={t('tabs.label')}>
        {TABS.map((tab) => (
          <NavLink key={tab.key} to={tab.path} className="tab">
            <UiGlyph name={tab.glyph} />
            <span>{t(`tabs.${tab.key}`)}</span>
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
