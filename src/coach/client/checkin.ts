import { useMutation, useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import type { CheckinAnswer, CheckinKind, CheckinQuestion } from '@/shared/checkin';
import { asLocalDate } from '@/shared/time';

/** How many weeks of answers the client page reads (the same twelve weeks as its charts). */
export const CHECKIN_WEEKS = 12;

export interface CheckinData {
  questions: CheckinQuestion[];
  /** Answers RLS lets the coach read (health data: with consent, inside an ended link's window). */
  answers: CheckinAnswer[];
  /** The language the client uses the app in, so the coach writes questions in it. */
  locale: 'en' | 'es';
}

class CheckinFailed extends Error {
  constructor(
    what: string,
    readonly code?: string,
  ) {
    super(`Check-in questions: couldn't ${what}`);
    this.name = 'CheckinFailed';
  }
}

/** A save refused because the client already has three questions. */
export const isFull = (error: unknown) => error instanceof CheckinFailed && error.code === '23514';

// Under the ['coach'] key, so the roster's pulses (an answer arriving) refresh them.
const checkinKey = (clientId: string) => ['coach', 'checkin', clientId] as const;

interface QuestionRow {
  id: number;
  kind: CheckinKind;
  prompt: string;
  low_label: string | null;
  high_label: string | null;
}
interface AnswerRow extends QuestionRow {
  question_id: number | null;
  week_start: string;
  scale: number | null;
  answer: string | null;
}

const questionOf = (q: QuestionRow): CheckinQuestion => ({
  id: q.id,
  kind: q.kind,
  prompt: q.prompt,
  lowLabel: q.low_label,
  highLabel: q.high_label,
});

/** The client's questions (this coach's), their answers from `since` and the client's language. */
export function useCheckin(clientId: string, since: string) {
  return useQuery({
    queryKey: [...checkinKey(clientId), since],
    queryFn: async (): Promise<CheckinData> => {
      const sb = await supabase();
      const [questions, answers, profile] = await Promise.all([
        sb
          .from('checkin_questions')
          .select('id, kind, prompt, low_label, high_label')
          .eq('client_id', clientId)
          .order('id')
          .overrideTypes<QuestionRow[], { merge: false }>(),
        sb
          .from('checkin_answers')
          .select('id, question_id, week_start, kind, prompt, low_label, high_label, scale, answer')
          .eq('client_id', clientId)
          .gte('week_start', since)
          .order('week_start')
          .overrideTypes<AnswerRow[], { merge: false }>(),
        sb.from('profiles').select('locale').eq('id', clientId).maybeSingle<{ locale: string }>(),
      ]);
      if (questions.error || answers.error) throw new CheckinFailed('load');
      return {
        questions: questions.data.map(questionOf),
        answers: answers.data.map((a) => ({
          ...questionOf(a),
          questionId: a.question_id,
          weekStart: asLocalDate(a.week_start),
          scale: a.scale,
          answer: a.answer,
        })),
        locale: profile.data?.locale === 'es' ? 'es' : 'en',
      };
    },
    networkMode: 'online',
    staleTime: 0,
  });
}

export interface QuestionFields {
  kind: CheckinKind;
  prompt: string;
  low_label: string | null;
  high_label: string | null;
}

/**
 * Adds, changes or removes one of the client's questions (RLS: the coach's own, at AAL2, while
 * coaching is open). Nothing is queued: offline it fails at once, so a question shown is one kept.
 * An answer already given keeps the words it answered.
 */
export function useSaveQuestion(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (q: { id: number | null; fields: QuestionFields }) => {
      const sb = await supabase();
      if (q.id === null) {
        const { data } = await sb.auth.getSession();
        const me = data.session?.user.id;
        if (!me) throw new CheckinFailed('save (signed out)');
        const { error } = await sb
          .from('checkin_questions')
          .insert({ coach_id: me, client_id: clientId, ...q.fields });
        if (error) throw new CheckinFailed('save', error.code);
        return;
      }
      const { error, count } = await sb
        .from('checkin_questions')
        .update(q.fields, { count: 'exact' })
        .eq('id', q.id);
      if (error || count === 0) throw new CheckinFailed('save', error?.code);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: checkinKey(clientId) }),
  });
}

export function useRemoveQuestion(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (id: number) => {
      const sb = await supabase();
      const { error, count } = await sb.from('checkin_questions').delete({ count: 'exact' }).eq('id', id);
      if (error || count === 0) throw new CheckinFailed('remove');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: checkinKey(clientId) }),
  });
}
