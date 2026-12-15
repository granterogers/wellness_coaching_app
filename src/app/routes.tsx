import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate } from 'react-router';
import { Today } from '@/client/Today';
import { Join } from '@/client/Join';
import { NotFound } from '@/app/NotFound';
import { Loading } from '@/app/Loading';
import { RequireSession, SignedOutOnly } from '@/app/RequireSession';

// Coach and styleguide code is lazy-loaded so it never ships in the client's initial bundle.
const CoachApp = lazy(() => import('@/coach/CoachApp'));
const Styleguide = lazy(() => import('@/app/Styleguide'));

export const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/today" replace /> },
  {
    path: '/today',
    element: (
      <RequireSession>
        <Today />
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
