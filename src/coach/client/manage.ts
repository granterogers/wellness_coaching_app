import { useMutation } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import type { LinkStatus } from '@/shared/flags';
import { COACH_KEY } from '../roster/data';

/** The changes the coach makes to a link (`public.set_client_status` decides which are allowed). */
export type StatusChange = 'paused' | 'active' | 'ended' | 'withdrawn';

/** What the coach may change a link to from where it is now. */
export function changesFrom(status: LinkStatus): StatusChange[] {
  if (status === 'invited') return ['withdrawn'];
  if (status === 'active') return ['paused', 'ended'];
  if (status === 'paused') return ['active', 'ended'];
  return [];
}

export type StatusFailure = 'network' | 'refused' | 'auth' | 'other';

export class StatusFailed extends Error {
  constructor(readonly reason: StatusFailure) {
    super(`Client status: couldn't change it (${reason})`);
    this.name = 'StatusFailed';
  }
}

/**
 * Changes the link's status as the coach (`set_client_status`, which locks the link first). A
 * change sent again after a lost answer is refused as invalid (22023) once the first landed, so a
 * refusal is checked against the link: already at the new status means done.
 */
export function useSetStatus(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (to: StatusChange) => {
      const sb = await supabase();
      const res = await sb.rpc('set_client_status', { client: clientId, new_status: to });
      if (!res.error) return;
      const now = await sb
        .from('coach_clients')
        .select('status')
        .eq('client_id', clientId)
        .eq('coach_id', localUserId() ?? '')
        .maybeSingle<{ status: LinkStatus }>();
      if (!now.error && now.data?.status === to) return;
      // PostgREST answers a request that never reached the database with no code.
      const code = res.error.code;
      if (!code) throw new StatusFailed('network');
      if (code.startsWith('PGRST30')) throw new StatusFailed('auth');
      throw new StatusFailed(code === '22023' || code === '42501' ? 'refused' : 'other');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: COACH_KEY }),
  });
}
