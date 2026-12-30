import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import {
  detailWindow,
  fetchRanges,
  lastDetailDay,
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
  'programme_ends_on, health_consent, sees_logs, last_active_at, days, unheard_voice_notes, health_updated, ' +
  'ended_at, member_since, avatar_path, unread_messages';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ClientDetailData {
  entry: RosterEntry;
  summary: ClientSummary;
  /** The twelve weeks shown: to the client's today, or to the last day of an ended link. */
  window: { from: LocalDate; to: LocalDate };
  /** The link has ended: days after `window.to` are after coaching, not still to come. */
  ended: boolean;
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
  programme_items: { valid_from: string; valid_to: string | null; practices?: { type: string } | null }[];
}

/**
 * One client's detail, through the coach's RLS: their roster row (status, consent, their today),
 * the last twelve weeks of what was due and done, their feelings, voice notes, reflections and rest
 * days, and their programmes' dates. Without consent RLS returns no logs and the page says so
 * instead of drawing empty charts; for an ended link the weeks end on its last day, as RLS hides
 * anything recorded after it.
 */
export async function loadClientDetail(
  clientId: string,
  locale: string,
  now = new Date(),
): Promise<ClientDetailData> {
  // A malformed link names nobody (and would only make PostgREST answer with an error).
  if (!UUID.test(clientId)) throw new ClientNotFound();
  const sb = await supabase();
  const coach = localUserId();
  if (coach === null) throw new ClientLoadFailed('session');
  const row = await sb
    .from('coach_client_summary')
    .select(SUMMARY)
    .eq('coach_id', coach)
    .eq('client_id', clientId)
    .maybeSingle<SummaryRow & { ended_at: string | null }>();
  if (row.error) throw new ClientLoadFailed('summary');
  if (row.data === null || row.data.status === 'withdrawn') throw new ClientNotFound();
  const summary = summaryFromRow(row.data);
  const roster = buildRoster([row.data], now, locale);
  const entry = roster.current[0] ?? roster.members[0] ?? roster.past[0];
  if (entry === undefined) throw new ClientNotFound();
  const endedAt = summary.status === 'ended' ? row.data.ended_at : null;
  const window = detailWindow(lastDetailDay(summary.today, endedAt, summary.timeZone));
  const ended = endedAt !== null;

  const programmes = await sb
    .from('programmes')
    // With each item's type: a supplement's change is no "programme changed" mark (DECISIONS
    // 2026-12-23), as it changes nothing the timeline counts.
    .select('id, title, starts_on, ends_on, programme_items(valid_from, valid_to, practices(type))')
    .eq('client_id', clientId)
    // A draft was never the client's; due_items leaves drafts out too.
    .neq('status', 'draft')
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
    items: p.programme_items
      .filter((i) => i.practices?.type !== 'supplement')
      .map((i) => ({
        validFrom: asLocalDate(i.valid_from),
        validTo: i.valid_to === null ? null : asLocalDate(i.valid_to),
      })),
  }));

  const empty = { items: [] as WeekItem[], restDays: [], feelings: [], voiceNotes: [], reflections: [] };
  if (!summary.seesLogs) return { entry, summary, window, ended, programmes: spans, ...empty };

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
      .select('id, feedback_id, duration_sec, mime_type, heard_by_coach_at, created_at')
      .eq('client_id', clientId)
      // Every note still to hear, however old: the roster counts them all, and each needs its button.
      .or(`created_at.gte.${since},heard_by_coach_at.is.null`)
      .overrideTypes<
        {
          id: number;
          feedback_id: number | null;
          duration_sec: number;
          mime_type: string;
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
    ended,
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
      mimeType: v.mime_type,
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

export function useClientDetail(clientId: string, enabled = true) {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return useQuery({
    enabled,
    queryKey: [...clientKey(clientId), locale],
    queryFn: () => loadClientDetail(clientId, locale),
    networkMode: 'online',
    // A client who isn't the coach's won't become one by asking again.
    retry: (count, error) => !(error instanceof ClientNotFound) && count < 1,
  });
}

/**
 * Marks a voice note heard (an RPC: RLS can't limit a write to one column), shown at once and put
 * back if the write fails. Offline it fails straight away rather than waiting: nothing is queued, so
 * the coach never sees "Heard" for a write that a reload would drop.
 */
export function useMarkHeard(clientId: string) {
  const key = clientKey(clientId);
  return useMutation({
    networkMode: 'always',
    mutationFn: async (noteId: number) => {
      const sb = await supabase();
      const { error } = await sb.rpc('mark_voice_note_heard', { note_id: noteId });
      if (error) throw new ClientLoadFailed('mark heard');
    },
    onMutate: async (noteId) => {
      // A refetch already on its way would land after this and bring the button back.
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueriesData<ClientDetailData>({ queryKey: key });
      queryClient.setQueriesData<ClientDetailData>(
        { queryKey: key },
        (old) =>
          old && {
            ...old,
            voiceNotes: old.voiceNotes.map((v) => (v.id === noteId ? { ...v, heard: true } : v)),
          },
      );
      return { before };
    },
    onError: (_error, _noteId, context) => {
      for (const [k, data] of context?.before ?? []) queryClient.setQueryData(k, data);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: COACH_KEY });
    },
  });
}
