import { lazy, Suspense } from 'react';
import { Navigate, type RouteObject } from 'react-router';
import { Today } from '@/client/Today';
import { ClientShell } from '@/client/ClientShell';
import { MeScreen, ProgressScreen, SessionsScreen, WeekScreen } from '@/client/tabs';
import { NotFound } from '@/app/NotFound';
import { Loading } from '@/app/Loading';
import { RouteError } from '@/app/RouteError';
import { RequireSession, SignedOutOnly } from '@/app/RequireSession';

// Coach and styleguide code is lazy-loaded so it never ships in the client's initial bundle.
const CoachApp = lazy(() => import('@/coach/CoachApp'));
const Styleguide = lazy(() => import('@/app/Styleguide'));
// Onboarding shows once per client, so it loads only when needed.
const Welcome = lazy(() => import('@/client/Welcome'));
// Messages with the coach open from Sessions (DECISIONS 2026-12-30), so they load when opened.
const Messages = lazy(() => import('@/client/messages/Messages'));
// Today is the first screen, so it ships with the app; the other tabs and sign-in load when opened
// (and are saved on the device by the service worker, so they open offline too).
const Join = {
  lazy: async () => {
    const { Join: Screen } = await import('@/client/Join');
    return {
      Component: () => (
        <SignedOutOnly>
          <Screen />
        </SignedOutOnly>
      ),
    };
  },
};

/**
 * The app's routes. The browser's router is made from them in ./router; the build also renders
 * /join from them ahead of time (./prerender.tsx, DECISIONS 2026-12-29), so they make no router of
 * their own and touch nothing of the browser's as they load.
 */
export const routes: RouteObject[] = [
  {
    // A screen that can't load (or throws) shows a calm error with a reload, never a blank page.
    errorElement: <RouteError />,
    hydrateFallbackElement: <Loading />,
    children: [
      { path: '/', element: <Navigate to="/today" replace /> },
      {
        element: (
          <RequireSession>
            <ClientShell />
          </RequireSession>
        ),
        children: [
          { path: '/today', element: <Today /> },
          { path: '/week', element: <WeekScreen /> },
          { path: '/progress', element: <ProgressScreen /> },
          { path: '/sessions', element: <SessionsScreen /> },
          { path: '/sessions/messages', element: <Messages /> },
          { path: '/me', element: <MeScreen /> },
        ],
      },
      {
        path: '/welcome',
        element: (
          <RequireSession>
            <Suspense fallback={<Loading />}>
              <Welcome />
            </Suspense>
          </RequireSession>
        ),
      },
      { path: '/join', ...Join },
      // How the app works, as a film: public (the invite email links here), its own chunk.
      { path: '/guide', lazy: () => import('@/client/AppGuide').then((m) => ({ Component: m.AppGuide })) },
      {
        path: '/coach/*',
        element: (
          <Suspense fallback={<Loading />}>
            <CoachApp />
          </Suspense>
        ),
      },
      {
        path: '/styleguide',
        element: (
          <Suspense fallback={<Loading />}>
            <Styleguide />
          </Suspense>
        ),
      },
      { path: '*', element: <NotFound /> },
    ],
  },
];
