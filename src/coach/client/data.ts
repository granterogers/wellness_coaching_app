import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import {
  detailWindow,
  fetchRanges,
  type Feeling,
  type ProgrammeSpan,
  type VoiceNote,
  type WeekReflection,
} from '@/shared/clientDetail';
import type { PracticeType } from '@/shared/practice';
import { summaryFromRow, type ClientSummary, type SummaryRow } from '@/shared/flags';
import { buildRoster, type RosterEntry } from '@/shared/roster';
import { addDays, asLocalDate, type LocalDate } from '@/shared/time';
import type { WeekItem } from '@/shared/week';
import { COACH_KEY } from '../roster/data';

export const clientKey = (clientId: string) => [...COACH_KEY, 'client', clientId] as const;

const SUMMARY =
  'client_id, full_name, timezone, status, invited_at, started_on, today, programme_id, programme_starts_on, ' +
  'programme_ends_on, health_consent, sees_logs, last_active_at, days, unheard_voice_notes, health_updated';

export interface ClientDetailData {
  entry: RosterEntry;
  summary: ClientSummary;
  window: { from: LocalDate; to: LocalDate };
  items: WeekItem[];
  restDays: { day: LocalDate; createdAt: string }[];
  feelings: Feeling[];
  voiceNotes: VoiceNote[];
  reflections: WeekReflection[];
  programmes: ProgrammeSpan[];
}

export class ClientLoadFailed extends Error {
  constructor(what: string) {
    super(`Client detail: couldn't load ${what}`);
    this.name = 'ClientLoadFailed';
  }
}

/** The client isn't one of the coach's (or never was): nothing to show. */
export class ClientNotFound extends Error {
  constructor() {
    super('Client detail: not one of the coach’s clients');
    this.name = 'ClientNotFound';
  }
}

interface FeedbackRow {
  id: number;
  mood: number;
  note: string | null;
  created_at: string;
  completions: {
    scheduled_for: string;
    programme_items: { practices: { type: PracticeType; title_en: string; title_es: string } | null } | null;
  };
}

interface ProgrammeRow {
  id: string;
  title: string;
  starts_on: string;
  ends_on: string;
  programme_items: { valid_from: string; valid_to: string | null }[];
}

/**
 * One client's detail, through the coach's RLS: their roster row (status, consent, their today),
 * the last twelve weeks of what was due and done, their feelings, voice notes, reflections and rest
 * days, and their programmes' dates. Without consent (or outside an ended link's window) RLS returns
 * no logs, and the page says so instead of drawing empty charts.
 */
export async function loadClientDetail(
  clientId: string,
  locale: string,
  now = new Date(),
): Promise<ClientDetailData> {
  const sb = await supabase();
  const coach = localUserId();
  if (coach === null) throw new ClientLoadFailed('session');
  const row = await sb
    .from('coach_client_summary')
    .select(SUMMARY)
    .eq('coach_id', coach)
    .eq('client_id', clientId)
    .maybeSingle<SummaryRow>();
  if (row.error) throw new ClientLoadFailed('summary');
  if (row.data === null || row.data.status === 'withdrawn') throw new ClientNotFound();
  const summary = summaryFromRow(row.data);
  const roster = buildRoster([row.data], now, locale);
  const entry = roster.current[0] ?? roster.past[0];
  if (entry === undefined) throw new ClientNotFound();
  const window = detailWindow(summary.today);

  const programmes = await sb
    .from('programmes')
    .select('id, title, starts_on, ends_on, programme_items(valid_from, valid_to)')
    .eq('client_id', clientId)
    .lte('starts_on', window.to)
    .gte('ends_on', window.from)
    .order('starts_on')
    .overrideTypes<ProgrammeRow[], { merge: false }>();
  if (programmes.error) throw new ClientLoadFailed('programmes');
  const spans: ProgrammeSpan[] = programmes.data.map((p) => ({
    id: p.id,
    title: p.title,
    startsOn: asLocalDate(p.starts_on),
    endsOn: asLocalDate(p.ends_on),
    items: p.programme_items.map((i) => ({
      validFrom: asLocalDate(i.valid_from),
      validTo: i.valid_to === null ? null : asLocalDate(i.valid_to),
    })),
  }));

  const empty = { items: [] as WeekItem[], restDays: [], feelings: [], voiceNotes: [], reflections: [] };
  if (!summary.seesLogs) return { entry, summary, window, programmes: spans, ...empty };

  // Voice notes and rest days are stamped in UTC; a day either side covers every zone.
  const since = `${addDays(window.from, -1)}T00:00:00Z`;
  const [weeks, rests, feedback, voice, reflections] = await Promise.all([
    Promise.all(
      fetchRanges(window.from, window.to).map((r) =>
        sb.rpc('week_items', { client: clientId, from_date: r.from, to_date: r.to }),
      ),
    ),
    sb
      .from('rest_days')
      .select('local_date, created_at')
      .eq('client_id', clientId)
      .gte('local_date', window.from)
      .overrideTypes<{ local_date: string; created_at: string }[], { merge: false }>(),
    sb
      .from('feedback')
      .select(
        'id, mood, note, created_at, completions!inner(scheduled_for, programme_items(practices(type, title_en, title_es)))',
      )
      .eq('client_id', clientId)
      .gte('completions.scheduled_for', window.from)
      .overrideTypes<FeedbackRow[], { merge: false }>(),
    sb
      .from('voice_notes')
      .select('id, feedback_id, duration_sec, heard_by_coach_at, created_at')
      .eq('client_id', clientId)
      .gte('created_at', since)
      .overrideTypes<
        {
          id: number;
          feedback_id: number | null;
          duration_sec: number;
          heard_by_coach_at: string | null;
          created_at: string;
        }[],
        { merge: false }
      >(),
    sb
      .from('reflections')
      .select('id, week_start, mood, text, updated_at')
      .eq('client_id', clientId)
      .gte('week_start', window.from)
      .overrideTypes<
        { id: number; week_start: string; mood: number | null; text: string | null; updated_at: string }[],
        { merge: false }
      >(),
  ]);
  for (const [what, r] of [
    ['days', weeks.find((w) => w.error) ?? { error: null }],
    ['rest days', rests],
    ['feelings', feedback],
    ['voice notes', voice],
    ['reflections', reflections],
  ] as const)
    if (r.error) throw new ClientLoadFailed(what);

  return {
    entry,
    summary,
    window,
    programmes: spans,
    items: weeks.flatMap((w) => (w.data ?? []) as WeekItem[]),
    restDays: (rests.data ?? []).map((r) => ({ day: asLocalDate(r.local_date), createdAt: r.created_at })),
    feelings: (feedback.data ?? []).map((f) => {
      const practice = f.completions.programme_items?.practices;
      return {
        id: f.id,
        day: asLocalDate(f.completions.scheduled_for),
        mood: f.mood,
        note: f.note,
        createdAt: f.created_at,
        practiceType: practice?.type ?? 'meditation',
        titleEn: practice?.title_en ?? '',
        titleEs: practice?.title_es ?? '',
      };
    }),
    voiceNotes: (voice.data ?? []).map((v) => ({
      id: v.id,
      createdAt: v.created_at,
      durationSec: v.duration_sec,
      heard: v.heard_by_coach_at !== null,
      feedbackId: v.feedback_id,
    })),
    reflections: (reflections.data ?? []).map((r) => ({
      id: r.id,
      weekStart: asLocalDate(r.week_start),
      mood: r.mood,
      text: r.text,
      updatedAt: r.updated_at,
    })),
  };
}

export function useClientDetail(clientId: string) {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return useQuery({
    queryKey: [...clientKey(clientId), locale],
    queryFn: () => loadClientDetail(clientId, locale),
    networkMode: 'online',
    // A client who isn't the coach's won't become one by asking again.
    retry: (count, error) => !(error instanceof ClientNotFound) && count < 1,
  });
}

/** Marks a voice note heard (an RPC: RLS can't limit a write to one column), shown at once. */
export function useMarkHeard(clientId: string) {
  return useMutation({
    mutationFn: async (noteId: number) => {
      const sb = await supabase();
      const { error } = await sb.rpc('mark_voice_note_heard', { note_id: noteId });
      if (error) throw new ClientLoadFailed('mark heard');
    },
    onMutate: (noteId) => {
      queryClient.setQueriesData<ClientDetailData>(
        { queryKey: clientKey(clientId) },
        (old) =>
          old && {
            ...old,
            voiceNotes: old.voiceNotes.map((v) => (v.id === noteId ? { ...v, heard: true } : v)),
          },
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: COACH_KEY });
    },
  });
}
