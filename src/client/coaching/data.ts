import { useIsRestoring, useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { onSent } from '@/adapters/queue';
import { supabase } from '@/adapters/supabase';
import { clientKey, queryClient } from '@/app/queryClient';
import { coachingRead, coachingState, type CoachingState } from '@/shared/coaching';
import { openUnread } from '@/shared/messages';

/** How long the links read may take before it counts as failed. */
const READ_TIMEOUT_MS = 2000;

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Coaching: couldn't load ${what}`);
    this.name = 'LoadFailed';
  }
}

/** How many of the coach's messages the client hasn't read (the Sessions tab's dot). */
export const unreadKey = () => clientKey('messages-unread');

/** The client's thread with their coach (the Messages screen's data). */
export const threadKey = (userId: string | null) => ['client', userId, 'messages'];

// A message the server took leaves the queue: the thread is read again, so it shows as the server's.
// Here, always loaded, rather than with the Messages screen: a replay may send from any screen.
onSent(async (write, userId) => {
  if (write.kind !== 'message') return;
  await queryClient.invalidateQueries({ queryKey: threadKey(userId) });
});

/**
 * The client's own links to a coach (RLS: their own rows), read as one state. The same request
 * counts the coach's messages not yet read in each (DECISIONS 2026-12-30), so the Sessions tab can
 * show a dot without a read of its own on every screen.
 */
async function loadCoaching(userId: string): Promise<CoachingState> {
  const sb = await supabase();
  // Bounded: the client library retries a failed request for seconds, and the app waits for this
  // answer only briefly.
  const { data, error } = await sb
    .from('coach_clients')
    .select('status, unread:messages(count)')
    .eq('client_id', userId)
    .eq('unread.sender', 'coach')
    .is('unread.read_at', null)
    .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
  if (error) throw new LoadFailed('links');
  const rows = (Array.isArray(data) ? data : []) as { status?: unknown; unread?: unknown }[];
  queryClient.setQueryData(unreadKey(), openUnread(rows));
  return coachingState(rows.flatMap((r) => (typeof r.status === 'string' ? [r.status] : [])));
}

/** How many of the coach's messages wait unread, as last read with the links (0 until then). */
export function useUnreadMessages(): number {
  const query = useQuery<number>({
    queryKey: unreadKey(),
    queryFn: () => queryClient.getQueryData<number>(unreadKey()) ?? 0,
    enabled: false,
  });
  return query.data ?? 0;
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
