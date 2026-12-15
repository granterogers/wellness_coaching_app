import type { ReactNode } from 'react';
import { Navigate } from 'react-router';
import { hasLocalSession } from '@/adapters/auth';
import { afterSignIn } from '@/shared/join';

/**
 * Client screens need a signed-in client; anyone else goes to /join. The check is local and
 * synchronous (no network), so an installed app opened offline still shows its screens.
 */
export function RequireSession({ children }: { children: ReactNode }) {
  return hasLocalSession() ? children : <Navigate to="/join" replace />;
}

/**
 * /join is for signing in; someone who already has a session goes straight on: to Today, or back
 * to the coach area when they came from it.
 */
export function SignedOutOnly({ children }: { children: ReactNode }) {
  return hasLocalSession() ? <Navigate to={afterSignIn(location.search)} replace /> : children;
}
