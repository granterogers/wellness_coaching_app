import { useMutation, useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import type { GameSettings, ProgressDay, StreakMode } from '@/shared/points';
import { progressRanges, settingsFrom } from '@/shared/progress';
import { isoWeekStart, type LocalDate } from '@/shared/time';
import { clientKey } from './data';

class PointsLoadFailed extends Error {
  constructor(what: string) {
    super(`Coach points: couldn't load ${what}`);
    this.name = 'PointsLoadFailed';
  }
}

// Off the ['coach'] key on purpose: the roster's live pulses and the detail's own writes refresh
// everything under it, and a year of history shouldn't be read again for every client's tick.
const POINTS_KEY = ['coach-points'] as const;
const settingsKey = (clientId: string) => [...POINTS_KEY, clientId, 'settings'] as const;
const historyKey = (clientId: string) => [...POINTS_KEY, clientId, 'history'] as const;
/** History changes slowly for the coach's purposes; it's read again on opening the page after this. */
const HISTORY_STALE_MS = 5 * 60_000;

/**
 * The client's streak settings, as stored (defaults when the coach hasn't set any). For an ended
 * link, the ones in force when it ended, which the database kept on the link: the client's own
 * settings are only an open link's coach's to read.
 */
export function useCoachGameSettings(clientId: string, enabled: boolean, ended: boolean) {
  return useQuery({
    queryKey: [...settingsKey(clientId), ended],
    queryFn: async (): Promise<GameSettings> => {
      const sb = await supabase();
      if (ended) {
        const coach = localUserId();
        if (coach === null) throw new PointsLoadFailed('session');
        const link = await sb
          .from('coach_clients')
          .select('ended_streak_mode, ended_weekly_target, ended_pause_days')
          .eq('coach_id', coach)
          .eq('client_id', clientId)
          .maybeSingle<{
            ended_streak_mode: unknown;
            ended_weekly_target: unknown;
            ended_pause_days: unknown;
          }>();
        // An ended link always keeps its settings: no row means the link isn't this coach's to read.
        if (link.error || link.data === null) throw new PointsLoadFailed('settings');
        return settingsFrom({
          streak_mode: link.data.ended_streak_mode,
          weekly_target: link.data.ended_weekly_target,
          pause_days: link.data.ended_pause_days,
        });
      }
      const row = await sb
        .from('client_settings')
        .select('streak_mode, weekly_target, pause_days')
        .eq('client_id', clientId)
        .maybeSingle<{ streak_mode: unknown; weekly_target: unknown; pause_days: unknown }>();
      if (row.error) throw new PointsLoadFailed('settings');
      if (row.data === null) {
        // Made at sign-up, so none means the link is no longer open (ended or gone): the page reads
        // its status again, and an ended link then reads the settings it kept. Never the defaults
        // as if stored.
        void queryClient.invalidateQueries({ queryKey: clientKey(clientId) });
        throw new PointsLoadFailed('settings');
      }
      return settingsFrom(row.data);
    },
    enabled,
    networkMode: 'online',
  });
}

export interface CoachHistory {
  days: ProgressDay[];
  reflectionWeeks: LocalDate[];
}

/**
 * The client's days and reflection weeks from the start of this coaching link to `today` (the
 * client's today, or an ended link's last day), through the coach's RLS: what points are scored from
 * (DECISIONS 2026-12-17). Only asked while the coach may read their practice.
 */
export function useCoachHistory(
  clientId: string,
  startedOn: LocalDate | null,
  today: LocalDate,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...historyKey(clientId), startedOn, today],
    queryFn: async (): Promise<CoachHistory> => {
      if (startedOn === null) return { days: [], reflectionWeeks: [] };
      const sb = await supabase();
      const [reflections, ...chunks] = await Promise.all([
        sb
          .from('reflections')
          .select('week_start')
          .eq('client_id', clientId)
          .gte('week_start', isoWeekStart(startedOn))
          .lte('week_start', today)
          .overrideTypes<{ week_start: LocalDate }[], { merge: false }>(),
        ...progressRanges(startedOn, today).map((r) =>
          sb.rpc('progress_days', { client: clientId, from_date: r.from, to_date: r.to }),
        ),
      ]);
      if (reflections.error) throw new PointsLoadFailed('reflections');
      if (chunks.some((c) => c.error)) throw new PointsLoadFailed('progress');
      return {
        days: chunks.flatMap((c) => (c.data ?? []) as ProgressDay[]),
        reflectionWeeks: reflections.data.map((r) => r.week_start),
      };
    },
    enabled: enabled && startedOn !== null && startedOn <= today,
    staleTime: HISTORY_STALE_MS,
    networkMode: 'online',
  });
}

export type SaveSettingsResult = 'saved' | 'refused' | 'failed';

/** A streak type and its two numbers, as the coach chooses them. */
export interface StreakChoice {
  mode: StreakMode;
  target: number;
  pauses: number;
}

/**
 * Saves the client's streak settings through `set_game_settings` (the coach at AAL2, on an active
 * or paused link). Nothing is queued: offline it fails at once, so "Saved" always means saved.
 */
export function useSaveGameSettings(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (s: StreakChoice): Promise<SaveSettingsResult> => {
      try {
        const sb = await supabase();
        const { error } = await sb.rpc('set_game_settings', {
          client: clientId,
          mode: s.mode,
          target: s.target,
          pauses: s.pauses,
        });
        if (!error) return 'saved';
        // Not (or no longer) an open link of this coach's; anything else is worth trying again.
        return error.code === '42501' ? 'refused' : 'failed';
      } catch {
        return 'failed';
      }
    },
    onSuccess: (result, s) => {
      // Shown at once as stored (the form goes back to it), then read again to be sure.
      if (result === 'saved')
        // Saving needs an open link, whose settings are the client's own (not an ended link's).
        queryClient.setQueryData<GameSettings>([...settingsKey(clientId), false], {
          streak: s.mode,
          weeklyTarget: s.target,
          pauseDays: s.pauses,
        });
      // Refused: the link may have ended elsewhere; the page reads its status again, and an ended
      // link reads the settings it kept (the client's own would no longer come back). Otherwise only
      // the settings: the history doesn't depend on them (points are scored here).
      void queryClient.invalidateQueries({
        queryKey: result === 'refused' ? clientKey(clientId) : settingsKey(clientId),
      });
    },
  });
}
