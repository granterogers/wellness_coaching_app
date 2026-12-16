import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { REALTIME_SUBSCRIBE_STATES, type SupabaseClient } from '@supabase/supabase-js';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import { buildRoster, type Roster, type RosterRow } from '@/shared/roster';

/** Coach data is never written to disk (see queryClient: only `client` keys are saved). */
export const ROSTER_KEY = ['coach', 'roster'] as const;

const COLUMNS =
  'client_id, full_name, timezone, status, invited_at, started_on, today, programme_id, programme_starts_on, ' +
  'programme_ends_on, health_consent, sees_logs, last_active_at, days, unheard_voice_notes, health_updated';

/**
 * A slow refetch as a backstop for a pulse lost while the channel looked joined (the pulse is
 * best-effort: realtime.send swallows its own errors). Realtime normally makes this unnecessary.
 */
export const ROSTER_REFRESH_MS = 15 * 60 * 1000;

export class RosterLoadFailed extends Error {
  constructor() {
    super('Roster: could not load coach_client_summary');
    this.name = 'RosterLoadFailed';
  }
}

/** The coach's own rows of coach_client_summary (RLS decides what each holds). */
export async function loadRoster(locale: string, now = new Date()): Promise<Roster> {
  const sb = await supabase();
  const coach = localUserId();
  if (coach === null) throw new RosterLoadFailed();
  const { data, error } = await sb
    .from('coach_client_summary')
    .select(COLUMNS)
    .eq('coach_id', coach)
    .overrideTypes<RosterRow[], { merge: false }>();
  if (error) throw new RosterLoadFailed();
  return buildRoster(data, now, locale);
}

export function useRoster() {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return useQuery({
    queryKey: [...ROSTER_KEY, locale],
    queryFn: () => loadRoster(locale),
    networkMode: 'online',
    refetchInterval: ROSTER_REFRESH_MS,
  });
}

/** Bursts of changes (a tick, its feeling, a voice note) refetch once. */
export const PULSE_SETTLE_MS = 600;

type Realtime = Pick<SupabaseClient, 'channel' | 'getChannels' | 'removeChannel'> & {
  realtime: Pick<SupabaseClient['realtime'], 'setAuth'>;
};

/**
 * Joins the coach's private channel, `roster:<coach id>`, on which the database sends an empty
 * "roster" broadcast whenever something the coach may read changes
 * (supabase/migrations/20261225000000_roster_pulse.sql), and calls `onChange` once a burst of
 * pulses settles. After a drop (error, time-out, closed) the next successful join also calls it,
 * catching up on anything missed meanwhile; the first join doesn't, as the roster has just loaded.
 * Returns a function that leaves the channel; nothing is called after it.
 */
export async function joinRosterChannel(
  sb: Realtime,
  coach: string,
  onChange: () => void,
): Promise<() => void> {
  let live = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    if (!live) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (live) onChange();
    }, PULSE_SETTLE_MS);
  };
  // Private channels authorise with the signed-in user's token.
  await sb.realtime.setAuth();
  // One channel per topic: a channel left over (a remount before its removal finished) would
  // otherwise be handed back by `channel()` already joined, and never call back.
  const topic = `roster:${coach}`;
  await Promise.all(
    sb
      .getChannels()
      .filter((c) => c.topic === `realtime:${topic}`)
      .map((c) => sb.removeChannel(c)),
  );
  let dropped = false;
  const channel = sb
    .channel(topic, { config: { private: true } })
    .on('broadcast', { event: 'roster' }, settle)
    .subscribe((status) => {
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) {
        if (dropped) settle();
        dropped = false;
      } else dropped = true;
    });
  return () => {
    live = false;
    clearTimeout(timer);
    void sb.removeChannel(channel);
  };
}

/** Joins and leaves run one at a time, so a quick remount never races its own last channel. */
let joining: Promise<unknown> = Promise.resolve();

/**
 * Keeps the roster live (brief §10): each settled pulse refetches the roster through RLS; the
 * message itself carries nothing. Focus, reconnects and a slow interval refetch as usual.
 */
export function useRosterLive(): void {
  useEffect(() => {
    const coach = localUserId();
    if (coach === null) return;
    const unmounted = new AbortController();
    let leave = () => {};
    joining = joining
      .then(async () => {
        const sb = await supabase();
        const stop = await joinRosterChannel(sb, coach, () => {
          void queryClient.invalidateQueries({ queryKey: ROSTER_KEY });
        });
        if (unmounted.signal.aborted) stop();
        else leave = stop;
      })
      .catch(() => {
        // No live updates (offline, not configured): the roster still refetches on focus.
      });
    return () => {
      unmounted.abort();
      leave();
    };
  }, []);
}
