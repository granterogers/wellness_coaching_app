import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { onSent } from '@/adapters/queue';
import { supabase } from '@/adapters/supabase';
import { clientKey, queryClient } from '@/app/queryClient';
import { NOTHING_SEEN, type GameSettings, type ProgressDay, type SeenMilestones } from '@/shared/points';
import { progressRanges, settingsFrom, withSentFeedback } from '@/shared/progress';
import { localDateIn, type LocalDate } from '@/shared/time';

export interface PointsData {
  /** The client's day when these were loaded, and their time zone. */
  today: LocalDate;
  timeZone: string;
  /** The client's first day of coaching (their earliest accepted link). */
  startedOn: LocalDate;
  settings: GameSettings;
  /** One row per day from startedOn to today. */
  days: ProgressDay[];
  /** The weeks a reflection was saved (their Mondays). */
  reflectionWeeks: LocalDate[];
}

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Points: couldn't load ${what}`);
    this.name = 'LoadFailed';
  }
}

/**
 * Everything points are worked out from (DECISIONS 2026-12-17), in one query saved for offline
 * use: the coach's settings, a row per day of the client's history (progress_days, under their
 * RLS) and the weeks they reflected. Null before coaching has started.
 */
async function loadPoints(userId: string): Promise<PointsData | null> {
  const sb = await supabase();
  const [profile, link, settings, reflections] = await Promise.all([
    sb.from('profiles').select('timezone').eq('id', userId).maybeSingle<{ timezone: string }>(),
    sb
      .from('coach_clients')
      .select('started_on')
      .eq('client_id', userId)
      .not('started_on', 'is', null)
      .order('started_on', { ascending: true })
      .limit(1)
      .maybeSingle<{ started_on: LocalDate }>(),
    sb
      .from('client_settings')
      .select('streak_mode, weekly_target, pause_days')
      .eq('client_id', userId)
      .maybeSingle<{ streak_mode: unknown; weekly_target: unknown; pause_days: unknown }>(),
    sb
      .from('reflections')
      .select('week_start')
      .eq('client_id', userId)
      .overrideTypes<{ week_start: LocalDate }[], { merge: false }>(),
  ]);
  if (profile.error || !profile.data) throw new LoadFailed('profile');
  if (link.error) throw new LoadFailed('coaching');
  if (settings.error) throw new LoadFailed('settings');
  if (reflections.error) throw new LoadFailed('reflections');
  if (!link.data) return null;
  const today = localDateIn(new Date(), profile.data.timezone);
  const startedOn = link.data.started_on;
  const chunks = await Promise.all(
    progressRanges(startedOn, today).map((r) =>
      sb.rpc('progress_days', { client: userId, from_date: r.from, to_date: r.to }),
    ),
  );
  if (chunks.some((c) => c.error)) throw new LoadFailed('progress');
  return {
    today,
    timeZone: profile.data.timezone,
    startedOn,
    settings: settingsFrom(settings.data),
    days: chunks.flatMap((c) => (c.data ?? []) as ProgressDay[]),
    reflectionWeeks: reflections.data.map((r) => r.week_start),
  };
}

// Whatever the server accepts (a tick, a feeling, a rest day, a reflection) can change the points:
// they're read again with every client query once the queue has sent something (main.tsx). Today's
// own row is worked out on the device meanwhile, so nothing waits on that.
// A feeling the server accepted leaves the queue before the points are read again: move it into the
// saved history first, as Today does with a tick, so the points don't dip and rise (and announce
// "+2" twice). A read already on its way may predate it, so it is cancelled; the refetch after the
// sync replaces it. The key names the account that sent the write.
onSent(async (write, userId) => {
  if (write.kind !== 'feedback') return;
  const queryKey = ['client', userId, 'points'];
  await queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData<PointsData | null>(
    queryKey,
    (data) => data && { ...data, days: withSentFeedback(data.days, write) },
  );
});

export function usePoints() {
  const userId = localUserId();
  return useQuery({
    queryKey: clientKey('points'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadPoints(userId);
    },
    enabled: userId !== null,
  });
}

const seenKey = (userId: string) => `grw-milestones:${userId}`;

/** The milestone cards already shown on this device to the signed-in client. */
export function seenMilestones(): SeenMilestones {
  const userId = localUserId();
  if (!userId) return NOTHING_SEEN;
  try {
    const raw = localStorage.getItem(seenKey(userId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      const p = parsed as Record<string, unknown>;
      const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
      return {
        level: n(p.level, NOTHING_SEEN.level),
        weekly: n(p.weekly, NOTHING_SEEN.weekly),
        daily: n(p.daily, NOTHING_SEEN.daily),
      };
    }
  } catch {
    // A damaged record reads as nothing shown yet.
  }
  return NOTHING_SEEN;
}

export function saveSeenMilestones(seen: SeenMilestones): void {
  const userId = localUserId();
  if (userId) localStorage.setItem(seenKey(userId), JSON.stringify(seen));
}
