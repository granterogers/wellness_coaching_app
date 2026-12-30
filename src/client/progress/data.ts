import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { clientKey, queryClient } from '@/app/queryClient';
import { pointsQuery } from '../points/data';
import { feelingsFrom, type FeelingEntry } from '@/shared/progressView';
import { localDateIn, type LocalDate } from '@/shared/time';

/** A weekly reflection, as the client wrote it. */
export interface PastReflection {
  weekStart: LocalDate;
  mood: number | null;
  text: string | null;
}

export interface ProgressHistory {
  /** The client's feelings (one per tick that had one), from `feelingsFrom` their today on. */
  feelings: FeelingEntry[];
  /** Every weekly reflection, newest first. */
  reflections: PastReflection[];
}

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Progress: couldn't load ${what}`);
    this.name = 'LoadFailed';
  }
}

/** PostgREST answers at most this many rows a request; longer lists are read page by page. */
const PAGE = 1000;

/** How long the history counts as fresh between syncs. */
const HISTORY_STALE_MS = 30 * 60_000;

/**
 * What the Progress tab adds to the points' history (src/client/points/data.ts): the feelings the
 * client gave, with the day each practice was for, and their weekly reflections. Both are the
 * client's own rows, read under their RLS; nothing new on the server.
 */
async function loadHistory(userId: string): Promise<ProgressHistory> {
  // The client's time zone from the points' history (cached, and needed by the screen anyway).
  const [sb, points] = await Promise.all([supabase(), queryClient.query(pointsQuery())]);
  if (!points) return { feelings: [], reflections: [] };
  const from = feelingsFrom(localDateIn(new Date(), points.timeZone));
  const readFeelings = async () => {
    const feelings: FeelingEntry[] = [];
    for (let page = 0; ; page++) {
      const { data, error } = await sb
        .from('feedback')
        .select('id, mood, completions!inner(scheduled_for)')
        .eq('client_id', userId)
        .gte('completions.scheduled_for', from)
        .order('id', { ascending: true })
        .range(page * PAGE, page * PAGE + PAGE - 1)
        .overrideTypes<
          { id: number; mood: number; completions: { scheduled_for: LocalDate } | null }[],
          { merge: false }
        >();
      if (error) throw new LoadFailed('feelings');
      // An empty answer reads as no rows, whatever the client library makes of it.
      const rows = (data as typeof data | null) ?? [];
      for (const f of rows)
        if (f.completions) feelings.push({ day: f.completions.scheduled_for, mood: f.mood });
      if (rows.length < PAGE) return feelings;
    }
  };
  const [feelings, reflections] = await Promise.all([
    readFeelings(),
    sb
      .from('reflections')
      .select('week_start, mood, text')
      .eq('client_id', userId)
      .order('week_start', { ascending: false })
      .overrideTypes<
        { week_start: LocalDate; mood: number | null; text: string | null }[],
        { merge: false }
      >(),
  ]);
  if (reflections.error) throw new LoadFailed('reflections');
  return {
    feelings,
    reflections: reflections.data.map((r) => ({ weekStart: r.week_start, mood: r.mood, text: r.text })),
  };
}

function historyQuery() {
  const userId = localUserId();
  return {
    queryKey: clientKey('progress-history'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadHistory(userId);
    },
    enabled: userId !== null,
    // Up to 13 months of feelings: kept fresh by the sync (every client query is read again once a
    // write lands), so a press on the tab doesn't read it all again every 30 s.
    staleTime: HISTORY_STALE_MS,
  };
}

/** Saved for offline use with the other client queries, and read again after every sync. */
export function useProgressHistory() {
  return useQuery(historyQuery());
}

/**
 * Progress's data, fetched ahead from a press on its tab (src/client/tabs.ts), so it opens on it
 * rather than on a skeleton: its own history and the points' (the same queries and keys as the
 * screen's). Never a failure: the screen shows its own.
 */
export async function prefetchProgress(): Promise<void> {
  const query = historyQuery();
  if (!query.enabled) return;
  await Promise.all([
    queryClient.query(query).catch(() => undefined),
    queryClient.query(pointsQuery()).catch(() => undefined),
  ]);
}
