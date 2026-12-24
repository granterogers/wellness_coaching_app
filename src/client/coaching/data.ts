import { useIsRestoring, useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { clientKey } from '@/app/queryClient';
import { coachingRead, coachingState, type CoachingState } from '@/shared/coaching';

/** How long the links read may take before it counts as failed. */
const READ_TIMEOUT_MS = 2000;

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Coaching: couldn't load ${what}`);
    this.name = 'LoadFailed';
  }
}

/** The client's own links to a coach (RLS: their own rows), read as one state. */
async function loadCoaching(userId: string): Promise<CoachingState> {
  const sb = await supabase();
  // Bounded: the client library retries a failed request for seconds, and the app waits for this
  // answer only briefly.
  const { data, error } = await sb
    .from('coach_clients')
    .select('status')
    .eq('client_id', userId)
    .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
  if (error) throw new LoadFailed('links');
  const rows = (Array.isArray(data) ? data : []) as { status?: unknown }[];
  return coachingState(rows.flatMap((r) => (typeof r.status === 'string' ? [r.status] : [])));
}

/**
 * Whether this client's coaching is open. Kept with the rest of the client's cache, so a client whose
 * coaching ended sees the farewell straight away next time, even offline; refetched as usual (focus,
 * reconnect), so coaching that opens again shows the app again.
 */
/** Still asking the server for the first time (online): the app waits briefly before showing anything. */
export type CoachingRead = CoachingState | 'loading';

export function useCoaching(): CoachingRead {
  const userId = localUserId();
  const restoring = useIsRestoring();
  const query = useQuery({
    queryKey: clientKey('coaching'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadCoaching(userId);
    },
    enabled: userId !== null,
    // A failed read is tried again on focus or reconnect, not straight away: the app has moved on.
    retry: false,
  });
  return coachingRead({
    data: query.data,
    pending: query.isPending,
    fetching: query.fetchStatus === 'fetching',
    failures: query.failureCount,
    restoring,
  });
}
