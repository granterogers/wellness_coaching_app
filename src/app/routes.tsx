import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate } from 'react-router';
import { Today } from '@/client/Today';
import { ClientShell } from '@/client/ClientShell';
import { loadMe, loadSessions, loadWeek } from '@/client/tabs';
import { NotFound } from '@/app/NotFound';
import { Loading } from '@/app/Loading';
import { RouteError } from '@/app/RouteError';
import { RequireSession, SignedOutOnly } from '@/app/RequireSession';

// Coach and styleguide code is lazy-loaded so it never ships in the client's initial bundle.
const CoachApp = lazy(() => import('@/coach/CoachApp'));
const Styleguide = lazy(() => import('@/app/Styleguide'));
// Onboarding shows once per client, so it loads only when needed.
const Welcome = lazy(() => import('@/client/Welcome'));
// Today is the first screen, so it ships with the app; the other tabs and sign-in load when opened
// (and are saved on the device by the service worker, so they open offline too).
const Week = { lazy: async () => ({ Component: (await loadWeek()).Week }) };
const Sessions = { lazy: async () => ({ Component: (await loadSessions()).Sessions }) };
const Me = { lazy: async () => ({ Component: (await loadMe()).Me }) };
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

export const router = createBrowserRouter([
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
          { path: '/week', ...Week },
          { path: '/sessions', ...Sessions },
          { path: '/me', ...Me },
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
]);
