import { useMutation, useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import { cleanDetails, screeningHistory, type ScreeningHistory } from '@/shared/screening';
import { COACH_KEY } from '../roster/data';

class HealthFailed extends Error {
  constructor(what: string) {
    super(`Client health: couldn't ${what}`);
    this.name = 'HealthFailed';
  }
}

interface ScreeningRow {
  id: number;
  based_on_id: number | null;
  has_injury: boolean;
  has_condition: boolean;
  is_pregnant: boolean;
  details: string | null;
  created_at: string;
}

/**
 * Every screening version of the client's, through the coach's RLS (which returns none without
 * consent). Under the coach's key, so a roster pulse (a new version) refreshes it, but not under
 * the client page's own key, whose optimistic updates expect page data.
 */
export function useScreenings(clientId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...COACH_KEY, 'health', clientId],
    enabled,
    networkMode: 'online',
    queryFn: async (): Promise<ScreeningHistory | null> => {
      const sb = await supabase();
      const res = await sb
        .from('screenings')
        .select('id, based_on_id, has_injury, has_condition, is_pregnant, details, created_at')
        .eq('client_id', clientId)
        .order('id', { ascending: false })
        .overrideTypes<ScreeningRow[], { merge: false }>();
      if (res.error) throw new HealthFailed('load');
      return screeningHistory(
        res.data.map((r) => ({
          id: r.id,
          basedOnId: r.based_on_id,
          injury: r.has_injury,
          condition: r.has_condition,
          pregnant: r.is_pregnant,
          details: cleanDetails(r.details),
          createdAt: r.created_at,
        })),
      );
    },
  });
}

/**
 * The coach has seen version `seenId`: clears "Health info updated" up to it (never past it, so a
 * version that lands while the page is open still raises the flag). On success the roster and this
 * page refetch, so the flag goes. A failure changes nothing and the flag simply stays.
 */
export function useMarkHealthSeen(clientId: string) {
  return useMutation({
    networkMode: 'online',
    mutationFn: async (seenId: number) => {
      const sb = await supabase();
      const { error } = await sb.rpc('mark_health_seen', { client: clientId, seen_id: seenId });
      if (error) throw new HealthFailed('mark seen');
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: COACH_KEY });
    },
  });
}
