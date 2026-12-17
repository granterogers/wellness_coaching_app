import { useMutation, useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import type { GameSettings, ProgressDay, StreakMode } from '@/shared/points';
import { progressOf, progressRanges, settingsFrom, type Progress } from '@/shared/progress';
import type { LocalDate } from '@/shared/time';
import { COACH_KEY } from '../roster/data';

export interface CoachPoints {
  settings: GameSettings;
  /** Null while the coach can't read the client's practice (no consent, or not started). */
  progress: Progress | null;
}

class PointsLoadFailed extends Error {
  constructor(what: string) {
    super(`Coach points: couldn't load ${what}`);
    this.name = 'PointsLoadFailed';
  }
}

// Beside the detail's key, not under it: the detail's own updates rewrite everything under its key.
const pointsKey = (clientId: string) => [...COACH_KEY, 'points', clientId] as const;

/**
 * A client's streak settings and, where the coach may read their practice, their points, level and
 * streak (DECISIONS 2026-12-17), scored as the client's own screens score them, from the start of
 * this coaching link to `today` (the client's today, or an ended link's last day).
 */
async function loadCoachPoints(
  clientId: string,
  startedOn: LocalDate | null,
  today: LocalDate,
  seesLogs: boolean,
): Promise<CoachPoints> {
  const sb = await supabase();
  const settingsRow = await sb
    .from('client_settings')
    .select('streak_mode, weekly_target, pause_days')
    .eq('client_id', clientId)
    .maybeSingle<{ streak_mode: unknown; weekly_target: unknown; pause_days: unknown }>();
  if (settingsRow.error) throw new PointsLoadFailed('settings');
  const settings = settingsFrom(settingsRow.data);
  if (!seesLogs || startedOn === null || startedOn > today) return { settings, progress: null };
  const [reflections, ...chunks] = await Promise.all([
    sb
      .from('reflections')
      .select('week_start')
      .eq('client_id', clientId)
      .overrideTypes<{ week_start: LocalDate }[], { merge: false }>(),
    ...progressRanges(startedOn, today).map((r) =>
      sb.rpc('progress_days', { client: clientId, from_date: r.from, to_date: r.to }),
    ),
  ]);
  if (reflections.error) throw new PointsLoadFailed('reflections');
  if (chunks.some((c) => c.error)) throw new PointsLoadFailed('progress');
  const days = chunks.flatMap((c) => (c.data ?? []) as ProgressDay[]);
  return {
    settings,
    progress: progressOf(
      days,
      reflections.data.map((r) => r.week_start),
      startedOn,
      today,
      settings,
    ),
  };
}

export function useCoachPoints(
  clientId: string,
  startedOn: LocalDate | null,
  today: LocalDate,
  seesLogs: boolean,
) {
  return useQuery({
    queryKey: [...pointsKey(clientId), startedOn, today, seesLogs],
    queryFn: () => loadCoachPoints(clientId, startedOn, today, seesLogs),
    networkMode: 'online',
  });
}

export type SaveSettingsResult = 'saved' | 'refused' | 'failed';

/**
 * Saves the client's streak settings through `set_game_settings` (the coach at AAL2, on an active
 * or paused link). Nothing is queued: offline it fails at once, so "Saved" always means saved.
 */
export function useSaveGameSettings(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (s: {
      mode: StreakMode;
      target: number;
      pauses: number;
    }): Promise<SaveSettingsResult> => {
      try {
        const sb = await supabase();
        const { error } = await sb.rpc('set_game_settings', {
          client: clientId,
          mode: s.mode,
          target: s.target,
          pauses: s.pauses,
        });
        if (!error) return 'saved';
        return error.code === '42501' || error.code === '22023' ? 'refused' : 'failed';
      } catch {
        return 'failed';
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: pointsKey(clientId) });
      void queryClient.invalidateQueries({ queryKey: COACH_KEY, exact: true });
    },
  });
}
