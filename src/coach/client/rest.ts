import { useMutation, useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import { clientKey } from './data';

/** The weekly rest-day allowance the database takes (`set_rest_allowance`: 0 to 7). */
export const REST_DAYS_RANGE = { min: 0, max: 7 } as const;

class RestFailed extends Error {
  constructor(what: string) {
    super(`Rest allowance: couldn't ${what}`);
    this.name = 'RestFailed';
  }
}

// Off the ['coach'] key, as the streak settings are: only the coach changes it, from here, and a
// refused save (the link ended elsewhere) must not read the client's own settings again.
const restKey = (clientId: string) => ['coach-rest', clientId] as const;

/**
 * How many days a week the client may mark as rest (`client_settings.rest_days_per_week`), read
 * through the coach's RLS: only an open (active or paused) link's coach reads it.
 */
export function useRestAllowance(clientId: string, enabled: boolean) {
  return useQuery({
    queryKey: restKey(clientId),
    queryFn: async (): Promise<number> => {
      const sb = await supabase();
      const row = await sb
        .from('client_settings')
        .select('rest_days_per_week')
        .eq('client_id', clientId)
        .maybeSingle<{ rest_days_per_week: unknown }>();
      if (row.error) throw new RestFailed('load');
      const days = row.data?.rest_days_per_week;
      // Made at sign-up, so none means the link is no longer open: the page reads its status again.
      if (typeof days !== 'number') {
        void queryClient.invalidateQueries({ queryKey: clientKey(clientId), exact: true });
        throw new RestFailed('load (no settings)');
      }
      return days;
    },
    enabled,
    networkMode: 'online',
  });
}

export type SaveRestResult = 'saved' | 'refused' | 'failed';

/**
 * Sets the allowance through `set_rest_allowance` (the coach at AAL2, on an active or paused link).
 * Nothing is queued: offline it fails at once, so "Saved" always means saved.
 */
export function useSaveRestAllowance(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (days: number): Promise<SaveRestResult> => {
      try {
        const sb = await supabase();
        const { error } = await sb.rpc('set_rest_allowance', { client: clientId, days });
        if (!error) return 'saved';
        // Not (or no longer) an open link of this coach's; anything else is worth trying again.
        return error.code === '42501' ? 'refused' : 'failed';
      } catch {
        return 'failed';
      }
    },
    onSuccess: (result, days) => {
      if (result === 'saved') queryClient.setQueryData<number>(restKey(clientId), days);
      // Refused: the link may have ended elsewhere, so the page reads its status again.
      void queryClient.invalidateQueries({
        queryKey: result === 'refused' ? clientKey(clientId) : restKey(clientId),
      });
    },
  });
}
