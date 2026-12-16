import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate } from 'react-router';
import { Today } from '@/client/Today';
import { Week } from '@/client/Week';
import { Sessions } from '@/client/Sessions';
import { Me } from '@/client/Me';
import { ClientShell } from '@/client/ClientShell';
import { Join } from '@/client/Join';
import { NotFound } from '@/app/NotFound';
import { Loading } from '@/app/Loading';
import { RequireSession, SignedOutOnly } from '@/app/RequireSession';

// Coach and styleguide code is lazy-loaded so it never ships in the client's initial bundle.
const CoachApp = lazy(() => import('@/coach/CoachApp'));
const Styleguide = lazy(() => import('@/app/Styleguide'));
// Onboarding shows once per client, so it loads only when needed.
const Welcome = lazy(() => import('@/client/Welcome'));

export const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/today" replace /> },
  {
    element: (
      <RequireSession>
        <ClientShell />
      </RequireSession>
    ),
    children: [
      { path: '/today', element: <Today /> },
      { path: '/week', element: <Week /> },
      { path: '/sessions', element: <Sessions /> },
      { path: '/me', element: <Me /> },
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
  {
    path: '/join',
    element: (
      <SignedOutOnly>
        <Join />
      </SignedOutOnly>
    ),
  },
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
]);
