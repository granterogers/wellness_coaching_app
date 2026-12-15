import type { ReactNode } from 'react';
import { Navigate } from 'react-router';
import { hasLocalSession } from '@/adapters/auth';

/**
 * Client screens need a signed-in client; anyone else goes to /join. The check is local and
 * synchronous (no network), so an installed app opened offline still shows its screens.
 */
export function RequireSession({ children }: { children: ReactNode }) {
  return hasLocalSession() ? children : <Navigate to="/join" replace />;
}

/** /join is for signing in; a client who already has a session goes straight to Today. */
export function SignedOutOnly({ children }: { children: ReactNode }) {
  return hasLocalSession() ? <Navigate to="/today" replace /> : children;
}
