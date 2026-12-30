import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { REALTIME_SUBSCRIBE_STATES, type SupabaseClient } from '@supabase/supabase-js';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import { buildRoster, type Roster, type RosterRow } from '@/shared/roster';
import { SESSIONS_ROOT } from '../client/sessions';

/** Coach data is never written to disk (see queryClient: only `client` keys are saved). */
export const ROSTER_KEY = ['coach', 'roster'] as const;

const COLUMNS =
  'client_id, full_name, timezone, status, invited_at, started_on, today, programme_id, programme_starts_on, ' +
  'programme_ends_on, health_consent, sees_logs, last_active_at, days, unheard_voice_notes, health_updated, ' +
  'member_since, avatar_path, unread_messages';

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
/**
 * However long a burst lasts, it refetches at least this often: under steady activity (many
 * clients ticking at once) a quiet gap may never come, and the roster would wait for one.
 */
export const PULSE_MAX_WAIT_MS = 2000;

type Realtime = Pick<SupabaseClient, 'channel' | 'getChannels' | 'removeChannel'> & {
  realtime: Pick<SupabaseClient['realtime'], 'setAuth'>;
};

/** After the server closes the channel, rejoin after 1 s, 2 s, 4 s … at most 30 s apart. */
export const REJOIN_MAX_MS = 30_000;

/**
 * Joins the coach's private channel, `roster:<coach id>`, on which the database sends an empty
 * "roster" broadcast whenever something the coach may read changes
 * (supabase/migrations/20261225000000_roster_pulse.sql), and calls `onChange` once a burst of
 * pulses settles.
 *
 * Errors and time-outs are retried by realtime-js itself; a close from the server (an expired or
 * refused token) is not, so the channel is joined afresh, with a fresh token, after a backoff.
 * After any drop, the next successful join calls `onChange`, catching up on anything missed; the
 * first join doesn't, as the roster has just loaded. Returns a function that leaves the channel;
 * nothing is called after it.
 */
export async function joinRosterChannel(
  sb: Realtime,
  coach: string,
  onChange: () => void,
): Promise<() => void> {
  const left = new AbortController();
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let rejoinTimer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let dropped = false;
  let current: ReturnType<Realtime['channel']> | undefined;
  const topic = `roster:${coach}`;

  let burstStarted: number | undefined;
  const settle = () => {
    if (left.signal.aborted) return;
    clearTimeout(settleTimer);
    const now = Date.now();
    burstStarted ??= now;
    const wait = Math.min(PULSE_SETTLE_MS, burstStarted + PULSE_MAX_WAIT_MS - now);
    settleTimer = setTimeout(
      () => {
        burstStarted = undefined;
        if (!left.signal.aborted) onChange();
      },
      Math.max(0, wait),
    );
  };

  const join = async () => {
    // Private channels authorise with the signed-in user's (current) token.
    await sb.realtime.setAuth();
    // One channel per topic: a channel left over (a remount before its removal finished) would
    // otherwise be handed back by `channel()` already joined, and never call back.
    await Promise.all(
      sb
        .getChannels()
        .filter((c) => c.topic === `realtime:${topic}`)
        .map((c) => sb.removeChannel(c)),
    );
    if (left.signal.aborted) return;
    const channel = sb
      .channel(topic, { config: { private: true } })
      .on('broadcast', { event: 'roster' }, settle);
    current = channel;
    channel.subscribe((status) => {
      // A channel replaced or left says nothing more.
      if (left.signal.aborted || channel !== current) return;
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) {
        attempts = 0;
        if (dropped) settle();
        dropped = false;
        return;
      }
      dropped = true;
      if (status === REALTIME_SUBSCRIBE_STATES.CLOSED) rejoin();
    });
  };

  const rejoin = () => {
    clearTimeout(rejoinTimer);
    const delay = Math.min(REJOIN_MAX_MS, 1000 * 2 ** attempts);
    attempts += 1;
    rejoinTimer = setTimeout(() => {
      join().catch(rejoin);
    }, delay);
  };

  await join();
  return () => {
    left.abort();
    clearTimeout(settleTimer);
    clearTimeout(rejoinTimer);
    if (current) void sb.removeChannel(current);
  };
}

/** Joins and leaves run one at a time, so a quick remount never races its own last channel. */
let joining: Promise<unknown> = Promise.resolve();

/** Every coach query (roster, client detail) lives under this key, so one pulse refreshes them all. */
export const COACH_KEY = ['coach'] as const;

/** The coach's scheduled sessions not yet over, for the roster's next session (RLS: their own). */
export const NEXT_SESSIONS_KEY = [...COACH_KEY, 'next-sessions'] as const;

export interface NextSessionRow {
  clientId: string;
  startsAt: string;
  endsAt: string;
}

class NextSessionsFailed extends Error {
  constructor() {
    super('Roster: could not load the next sessions');
    this.name = 'NextSessionsFailed';
  }
}

export function useNextSessions() {
  return useQuery({
    queryKey: NEXT_SESSIONS_KEY,
    queryFn: async (): Promise<NextSessionRow[]> => {
      const sb = await supabase();
      const coach = localUserId();
      if (coach === null) throw new NextSessionsFailed();
      const { data, error } = await sb
        .from('sessions')
        .select('client_id, starts_at, ends_at')
        .eq('coach_id', coach)
        .eq('status', 'scheduled')
        .gt('ends_at', new Date().toISOString())
        // Soonest first, so a capped answer (PostgREST's max rows) still holds each next session.
        .order('starts_at')
        .overrideTypes<{ client_id: string; starts_at: string; ends_at: string }[], { merge: false }>();
      if (error) throw new NextSessionsFailed();
      return data.map((r) => ({ clientId: r.client_id, startsAt: r.starts_at, endsAt: r.ends_at }));
    },
    networkMode: 'online',
    refetchInterval: ROSTER_REFRESH_MS,
  });
}

/**
 * Keeps the coach area live (brief §10): each settled pulse refetches whatever coach data is on
 * screen (the roster, a client's detail) through RLS; the message itself carries nothing. Focus,
 * reconnects and a slow interval refetch as usual. Mounted once, by the coach area's shell.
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
          // A refetch already on its way finishes (cancelRefetch: false): under steady activity a
          // slow roster would otherwise be cancelled by the next pulse each time and stay stale.
          void queryClient.invalidateQueries({ queryKey: COACH_KEY }, { cancelRefetch: false });
          // A client's sessions on their detail page (kept off the coach key; see client/sessions.ts).
          void queryClient.invalidateQueries({ queryKey: SESSIONS_ROOT }, { cancelRefetch: false });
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
