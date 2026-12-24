import { useMutation } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import type { LinkStatus } from '@/shared/flags';
import { COACH_KEY } from '../roster/data';
import { sessionsKey } from './sessions';

/**
 * Where a link stands for the coach: its status, or an app member (an open link the coach isn't
 * coaching, DECISIONS 2026-12-24).
 */
export type ManageState = LinkStatus | 'member';

/** The state of a link with this status and membership. */
export function manageState(status: LinkStatus, member: boolean): ManageState {
  return member && (status === 'active' || status === 'paused') ? 'member' : status;
}

/**
 * The changes the coach makes to a link (`public.set_client_status` and `public.set_app_member`
 * decide which are allowed): a status, an app member, or back to coaching.
 */
export type StatusChange = 'paused' | 'active' | 'ended' | 'withdrawn' | 'member' | 'coaching';

/** What the coach may change a link to from where it is now. */
export function changesFrom(state: ManageState): StatusChange[] {
  if (state === 'invited') return ['withdrawn'];
  if (state === 'active') return ['paused', 'member', 'ended'];
  if (state === 'paused') return ['active', 'ended'];
  if (state === 'member') return ['coaching', 'ended'];
  return [];
}

/** Whether the link now stands where the change was meant to take it. */
export function landed(to: StatusChange, state: ManageState): boolean {
  return to === 'coaching' ? state === 'active' || state === 'paused' : state === to;
}

export type StatusFailure = 'network' | 'refused' | 'auth' | 'other';

export class StatusFailed extends Error {
  constructor(readonly reason: StatusFailure) {
    super(`Client status: couldn't change it (${reason})`);
    this.name = 'StatusFailed';
  }
}

/**
 * Changes the link's status or membership as the coach (`set_client_status` / `set_app_member`,
 * each locking the link first). A
 * change sent again after a lost answer is refused as invalid (22023) once the first landed, so a
 * refusal is checked against the link: already at the new status means done.
 */
export function useSetStatus(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (to: StatusChange) => {
      const sb = await supabase();
      const res =
        to === 'member' || to === 'coaching'
          ? await sb.rpc('set_app_member', { client: clientId, member: to === 'member' })
          : await sb.rpc('set_client_status', { client: clientId, new_status: to });
      if (!res.error) return;
      const now = await sb
        .from('coach_clients')
        .select('status, member_since')
        .eq('client_id', clientId)
        .eq('coach_id', localUserId() ?? '')
        .maybeSingle<{ status: LinkStatus; member_since: string | null }>();
      if (!now.error && now.data && landed(to, manageState(now.data.status, now.data.member_since !== null)))
        return;
      // PostgREST answers a request that never reached the database with no code: if the link
      // could be read and hasn't changed, nothing went through; if not, nobody knows yet.
      const code = res.error.code;
      if (!code) throw new StatusFailed(now.error ? 'network' : 'other');
      // Not coaching this person any more, or the sign-in no longer counts as the coach (AAL2).
      if (code === '42501' || code.startsWith('PGRST30')) throw new StatusFailed('auth');
      throw new StatusFailed(code === '22023' ? 'refused' : 'other');
    },
    // A withdrawn invite has no page: its detail isn't waited for (it would read "not found"
    // before the coach is taken back to the list).
    // Ending or withdrawing cancels the sessions still to come, so they refresh too.
    onSettled: (_data, error, to) => {
      void queryClient.invalidateQueries({ queryKey: sessionsKey(clientId) });
      const refresh = queryClient.invalidateQueries({ queryKey: COACH_KEY });
      return error === null && to === 'withdrawn' ? undefined : refresh;
    },
  });
}
