import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { onSent } from '@/adapters/queue';
import { supabase } from '@/adapters/supabase';
import { clientKey, queryClient } from '@/app/queryClient';
import { addDays, localDateIn, type LocalDate } from '@/shared/time';
import { applyWeekSent, gapToCheck, weekDays, type Reflection, type WeekItem } from '@/shared/week';

export interface Consistency {
  practised_days: number | null;
  scheduled_days: number | null;
}

export interface WeekData {
  timeZone: string;
  today: LocalDate;
  weekStart: LocalDate;
  items: WeekItem[];
  lastSeven: Consistency | null;
  month: Consistency | null;
  reflection: Reflection | null;
  /** This week's rest days, also on days with nothing due. */
  restDays: LocalDate[];
  /** Practice days missed since the last one practised (null: never practised), for "welcome back". */
  missedDays: number | null;
}

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Week: couldn't load ${what}`);
    this.name = 'LoadFailed';
  }
}

/**
 * Everything the Week screen needs, in one query (saved for offline use as one piece): this ISO
 * week's due items with ticks (week_items, under the client's RLS), consistency over the last
 * seven days and this month so far, this week's reflection, its rest days, and how many
 * practice days were missed since the last one practised.
 */
async function loadWeek(userId: string): Promise<WeekData> {
  const sb = await supabase();
  const profile = await sb
    .from('profiles')
    .select('timezone')
    .eq('id', userId)
    .maybeSingle<{ timezone: string }>();
  if (profile.error || !profile.data) throw new LoadFailed('profile');
  const timeZone = profile.data.timezone;
  const today = localDateIn(new Date(), timeZone);
  const days = weekDays(today);
  const weekStart = days[0] as LocalDate;
  const monthStart = `${today.slice(0, 8)}01` as LocalDate;
  const [items, lastSeven, month, reflection, last, rests] = await Promise.all([
    sb.rpc('week_items', { client: userId, from_date: weekStart, to_date: days[6] }),
    sb
      .rpc('consistency', { client: userId, from_date: addDays(today, -6), to_date: today })
      .maybeSingle<Consistency>(),
    sb
      .rpc('consistency', { client: userId, from_date: monthStart, to_date: today })
      .maybeSingle<Consistency>(),
    sb
      .from('reflections')
      .select('mood, text')
      .eq('client_id', userId)
      .eq('week_start', weekStart)
      .maybeSingle<Reflection>(),
    sb
      .from('completions')
      .select('scheduled_for')
      .eq('client_id', userId)
      .lt('scheduled_for', today)
      .order('scheduled_for', { ascending: false })
      .limit(1)
      .maybeSingle<{ scheduled_for: LocalDate }>(),
    sb
      .from('rest_days')
      .select('local_date')
      .eq('client_id', userId)
      .gte('local_date', weekStart)
      .lte('local_date', days[6] as LocalDate)
      .overrideTypes<{ local_date: LocalDate }[], { merge: false }>(),
  ]);
  if (items.error) throw new LoadFailed('practices');
  if (lastSeven.error || month.error) throw new LoadFailed('consistency');
  if (reflection.error) throw new LoadFailed('reflection');
  if (last.error) throw new LoadFailed('last practice');
  if (rests.error) throw new LoadFailed('rest days');
  // Practice days missed since then: only worth asking when enough calendar days have passed.
  const lastPractised = last.data?.scheduled_for ?? null;
  let missedDays = lastPractised === null ? null : 0;
  const gap = gapToCheck(lastPractised, today);
  if (gap) {
    const missed = await sb
      .rpc('consistency', { client: userId, from_date: gap.from, to_date: gap.to })
      .maybeSingle<Consistency>();
    if (missed.error) throw new LoadFailed('consistency');
    missedDays = missed.data?.scheduled_days ?? 0;
  }
  return {
    timeZone,
    today,
    weekStart,
    items: (items.data ?? []) as WeekItem[],
    lastSeven: lastSeven.data,
    month: month.data,
    reflection: reflection.data,
    restDays: rests.data.map((r) => r.local_date),
    missedDays,
  };
}

// As on Today: a write the server accepted goes into the cached week before it leaves the queue.
onSent(async (write, userId) => {
  const queryKey = ['client', userId, 'week'];
  await queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData<WeekData>(queryKey, (data) => data && applyWeekSent(data, write));
});

function weekQuery() {
  const userId = localUserId();
  return {
    queryKey: clientKey('week'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadWeek(userId);
    },
    enabled: userId !== null,
  };
}

export function useWeek() {
  return useQuery(weekQuery());
}

/**
 * The week, fetched ahead (from a press on the Week tab, src/client/tabs.ts), so Week opens on
 * it rather than on a skeleton. Through the same query as the screen (the same key, and the same
 * reads under RLS); nothing with nobody signed in, and never a failure (the screen shows its own).
 */
export function prefetchWeek(): Promise<void> {
  const query = weekQuery();
  if (!query.enabled) return Promise.resolve();
  return queryClient.query(query).then(
    () => undefined,
    () => undefined,
  );
}
