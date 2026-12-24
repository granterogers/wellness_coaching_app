import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { clientKey } from '@/app/queryClient';
import { coachingState, type CoachingState } from '@/shared/coaching';

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Coaching: couldn't load ${what}`);
    this.name = 'LoadFailed';
  }
}

/** The client's own links to a coach (RLS: their own rows), read as one state. */
async function loadCoaching(userId: string): Promise<CoachingState> {
  const sb = await supabase();
  const { data, error } = await sb.from('coach_clients').select('status').eq('client_id', userId);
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
  const query = useQuery({
    queryKey: clientKey('coaching'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadCoaching(userId);
    },
    enabled: userId !== null,
  });
  if (query.data) return query.data;
  // Offline (paused) or failed: can't tell, so nothing is held back.
  return query.isPending && query.fetchStatus === 'fetching' ? 'loading' : 'unknown';
}
