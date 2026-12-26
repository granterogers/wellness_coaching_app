import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { localUserId } from '@/adapters/auth';
import { addWrite, cancelWrite, holdWrite, onQueueChange, onSent, waitingWrites } from '@/adapters/queue';
import { supabase } from '@/adapters/supabase';
import { sendWrite } from '@/adapters/sync';
import { clientKey, queryClient } from '@/app/queryClient';
import type { QueuedWrite } from '@/shared/queue';
import { localDateIn, type LocalDate } from '@/shared/time';
import { applySupplementSent, type SupplementDay } from '@/shared/supplements';
import { GUIDE_COLUMNS, toGuide, type Guide } from '@/shared/guide';
import { applySent, type ProgrammeDates, type TodayItem } from '@/shared/today';

export interface TodayData {
  name: string;
  timeZone: string;
  day: LocalDate;
  items: TodayItem[];
  programmes: ProgrammeDates[];
  /**
   * Today's supplements (DECISIONS 2026-12-23), apart from the practices: never in the orbit.
   * Missing from a list saved on this device before supplements existed.
   */
  supplements?: SupplementDay[];
}

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Today: couldn't load ${what}`);
    this.name = 'LoadFailed';
  }
}

/**
 * Everything Today needs, in one query so it is saved for offline use as one piece: the client's
 * name and time zone, today's date there, what's due (todays_items, under the client's RLS) and
 * the live programmes' dates for `DAY n · N`, and today's supplements (supplement_days). The
 * supplements are a quiet extra: if they can't be read, Today still opens, with the ones saved on
 * this device (or none).
 */
async function loadToday(userId: string): Promise<TodayData> {
  const sb = await supabase();
  const profile = await sb.from('profiles').select('full_name, timezone').eq('id', userId).maybeSingle<{
    full_name: string;
    timezone: string;
  }>();
  if (profile.error || !profile.data) throw new LoadFailed('profile');
  const { full_name: name, timezone: timeZone } = profile.data;
  const day = localDateIn(new Date(), timeZone);
  const [items, programmes, supplements] = await Promise.all([
    sb.rpc('todays_items', { client: userId, local_date: day }),
    sb
      .from('programmes')
      .select('starts_on, ends_on')
      .eq('client_id', userId)
      .eq('status', 'active')
      .overrideTypes<ProgrammeDates[], { merge: false }>(),
    sb.rpc('supplement_days', { client: userId, from_date: day, to_date: day }),
  ]);
  if (items.error) throw new LoadFailed('practices');
  if (programmes.error) throw new LoadFailed('programmes');
  return {
    name,
    timeZone,
    day,
    items: (items.data ?? []) as TodayItem[],
    programmes: programmes.data,
    supplements: supplements.error
      ? (savedSupplements(userId, day) ?? [])
      : ((supplements.data ?? []) as SupplementDay[]),
  };
}

/**
 * Each practice's guide (DECISIONS 2026-12-26: illustration, timer, recording, day or night, why it
 * helps), by practice id, read through the practices' RLS. Loaded beside Today, never in its way:
 * until it arrives (or if it can't be read) the cards and sheet show the words alone, and the copy
 * saved on this device serves offline.
 */
async function loadGuides(ids: readonly string[]): Promise<Record<string, Guide>> {
  if (ids.length === 0) return {};
  const sb = await supabase();
  const res = await sb
    .from('practices')
    .select(GUIDE_COLUMNS)
    .in('id', [...ids])
    .overrideTypes<Record<string, unknown>[], { merge: false }>();
  if (res.error) throw new LoadFailed('guides');
  return Object.fromEntries(res.data.map((row) => [String(row.id), toGuide(row)]));
}

/** The guides of these practices; an empty set while loading or when they can't be read. */
export function useGuides(practiceIds: readonly string[]): Record<string, Guide> {
  const ids = [...new Set(practiceIds)].sort();
  const query = useQuery({
    queryKey: clientKey('guides', ids.join(',')),
    queryFn: () => loadGuides(ids),
    enabled: ids.length > 0,
    retry: false,
  });
  return query.data ?? EMPTY;
}
const EMPTY: Record<string, Guide> = {};

/** The supplements saved on this device for `day`, if any. */
function savedSupplements(userId: string, day: LocalDate): SupplementDay[] | undefined {
  const saved = queryClient.getQueryData<TodayData>(['client', userId, 'today']);
  return saved?.day === day ? saved.supplements : undefined;
}

// A write the server accepted leaves the queue before the refetch lands: put it into the cached
// answer first, so the card never flips back for a moment. A read already on its way may predate
// the write, so it is cancelled (the refetch after the sync replaces it). The key names the account
// that sent the write, never whoever is signed in by the time it answers.
onSent(async (write, userId) => {
  const queryKey = ['client', userId, 'today'];
  await queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData<TodayData>(
    queryKey,
    (data) =>
      data && {
        ...applySent(data, write),
        // A list saved before supplements existed has none.
        supplements: applySupplementSent(data.supplements ?? [], write),
      },
  );
});

export function useToday() {
  const userId = localUserId();
  return useQuery({
    queryKey: clientKey('today'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadToday(userId);
    },
    enabled: userId !== null,
  });
}

/** Today's list as last saved on this device, without loading it (for the points on other screens). */
export function useSavedToday() {
  const userId = localUserId();
  return useQuery({
    queryKey: clientKey('today'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadToday(userId);
    },
    enabled: false,
  });
}

/** The writes waiting on this device, kept current. */
export function useWaitingWrites(): QueuedWrite[] {
  return useSyncExternalStore(onQueueChange, waitingWrites, waitingWrites);
}

/** Saves a write on this device and sends it when it can. */
export function save(write: QueuedWrite): void {
  void addWrite(write, sendWrite);
}

/** Takes a held write back (undo). False when it has already gone. */
export const cancel = cancelWrite;

/** Holds a waiting write until `until`, or lets it go now with null. */
export function hold(id: string, until: Date | null): void {
  void holdWrite(id, until);
}
