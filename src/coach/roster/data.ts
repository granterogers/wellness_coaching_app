import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import { buildRoster, type Roster, type RosterRow } from './roster';

/** Coach data is never written to disk (see queryClient: only `client` keys are saved). */
export const ROSTER_KEY = ['coach', 'roster'] as const;

const COLUMNS =
  'client_id, full_name, timezone, status, invited_at, started_on, today, programme_id, programme_starts_on, ' +
  'programme_ends_on, health_consent, sees_logs, last_active_at, days, unheard_voice_notes, health_updated';

export class RosterLoadFailed extends Error {
  constructor() {
    super('Roster: could not load coach_client_summary');
    this.name = 'RosterLoadFailed';
  }
}

/** The coach's own rows of coach_client_summary (RLS decides what each holds). */
export async function loadRoster(now = new Date()): Promise<Roster> {
  const sb = await supabase();
  const coach = localUserId();
  if (coach === null) throw new RosterLoadFailed();
  const { data, error } = await sb
    .from('coach_client_summary')
    .select(COLUMNS)
    .eq('coach_id', coach)
    .overrideTypes<RosterRow[], { merge: false }>();
  if (error) throw new RosterLoadFailed();
  return buildRoster(data, now);
}

export function useRoster() {
  return useQuery({ queryKey: ROSTER_KEY, queryFn: () => loadRoster(), networkMode: 'online' });
}

/** Bursts of changes (a tick, its feeling, a voice note) refetch once. */
export const PULSE_SETTLE_MS = 600;

/**
 * Keeps the roster live (brief §10): one private channel, `roster:<coach id>`, on which the
 * database sends an empty "roster" broadcast whenever something the coach may read changes
 * (supabase/migrations/20261225000000_roster_pulse.sql). Each pulse refetches the roster through
 * RLS; the message itself carries nothing. Focus and reconnects refetch as usual, so a missed
 * pulse is caught up.
 */
export function useRosterLive(): void {
  useEffect(() => {
    const coach = localUserId();
    if (coach === null) return;
    const state = { live: true };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop = () => {};
    const refetch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ROSTER_KEY });
      }, PULSE_SETTLE_MS);
    };
    void (async () => {
      const sb = await supabase();
      // Private channels authorise with the signed-in user's token.
      await sb.realtime.setAuth();
      if (!state.live) return;
      const channel = sb
        .channel(`roster:${coach}`, { config: { private: true } })
        .on('broadcast', { event: 'roster' }, refetch)
        // Every change of the channel's state (joined, back after a drop) refetches once settled,
        // catching up on anything missed meanwhile.
        .subscribe(refetch);
      stop = () => {
        void sb.removeChannel(channel);
      };
    })().catch(() => {
      // No live updates (offline, not configured): the roster still refetches on focus.
    });
    return () => {
      state.live = false;
      clearTimeout(timer);
      stop();
    };
  }, []);
}
