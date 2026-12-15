import { useSyncExternalStore, type ReactNode } from 'react';
import { Navigate } from 'react-router';
import { hasLocalSession, isKnownCoach, onCoachKnown } from '@/adapters/auth';
import { afterSignIn } from '@/shared/join';

/**
 * Client screens need a signed-in client: no session goes to /join, and the coach goes to the coach
 * area once this device has read the coach role (activation or the coach gate; the gate also clears
 * it for anyone who is not the coach, so nobody can be bounced between the two).
 * The checks are local and synchronous (no network), so an installed app opened offline still
 * shows its screens.
 */
export function RequireSession({ children }: { children: ReactNode }) {
  const coach = useSyncExternalStore(onCoachKnown, isKnownCoach, () => false);
  if (!hasLocalSession()) return <Navigate to="/join" replace />;
  return coach ? <Navigate to="/coach" replace /> : children;
}

/**
 * /join is for signing in; someone who already has a session goes straight on: to Today, or back
 * to the coach area when they came from it.
 */
export function SignedOutOnly({ children }: { children: ReactNode }) {
  return hasLocalSession() ? <Navigate to={afterSignIn(location.search)} replace /> : children;
}
