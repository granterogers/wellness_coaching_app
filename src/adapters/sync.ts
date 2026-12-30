import type { SupabaseClient } from '@supabase/supabase-js';
import type { Answer, QueuedWrite } from '@/shared/queue';
import { supabase } from './supabase';
import { localUserId } from './auth';

interface Reply {
  error: { code?: string | null; message?: string | null } | null;
  status: number;
}
/** The answer, with the error's message when there is one (it tells the guards' refusals apart). */
const answer = ({ error, status }: Reply): Answer => ({
  status,
  code: error?.code ?? null,
  ...(error?.message ? { message: error.message } : {}),
});

/**
 * A write that hasn't been answered by then counts as no answer (status 0), so the queue moves on
 * and tries again on the next round (a timer, coming online, the app opening or becoming visible).
 * The limit covers the whole send, including supabase-js reading the session first, which may wait
 * for a token refresh: requests to Auth have their own limit (supabase.ts), but a send never waits
 * on it. Its requests share one signal, so none starts once the time is up.
 */
export const SEND_TIMEOUT_MS = 15_000;

/**
 * Sends one queued write to Supabase for `userId`, the account whose queue it is, and reports the
 * answer. RLS decides what is allowed. If someone else is signed in by now, nothing is sent.
 */
export async function sendWrite(
  write: QueuedWrite,
  userId: string,
  client?: SupabaseClient,
): Promise<Answer> {
  let sb: SupabaseClient;
  try {
    sb = client ?? (await supabase());
  } catch {
    return { status: 0 };
  }
  if (localUserId() !== userId) return { status: 401 };
  const limit = new AbortController();
  const late = new Promise<Answer>((resolve) => {
    limit.signal.addEventListener('abort', () => {
      resolve({ status: 0 });
    });
  });
  const timer = setTimeout(() => {
    limit.abort(new DOMException('No answer in time', 'TimeoutError'));
  }, SEND_TIMEOUT_MS);
  try {
    return await Promise.race([send(sb, write, userId, limit.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function send(
  sb: SupabaseClient,
  write: QueuedWrite,
  userId: string,
  signal: AbortSignal,
): Promise<Answer> {
  switch (write.kind) {
    case 'tick':
      return answer(
        await sb
          .rpc('record_completion', {
            item: write.itemId,
            local_date: write.day,
            tz: write.tz,
            status: write.status,
            completed_at: write.completedAt,
            client_generated_id: write.id,
          })
          .abortSignal(signal),
      );
    case 'untick':
      return answer(
        await sb
          .from('completions')
          .delete()
          .eq('programme_item_id', write.itemId)
          .eq('scheduled_for', write.day)
          .abortSignal(signal),
      );
    case 'rest':
      return answer(
        await sb.from('rest_days').insert({ client_id: userId, local_date: write.day }).abortSignal(signal),
      );
    case 'unrest':
      return answer(await sb.from('rest_days').delete().eq('local_date', write.day).abortSignal(signal));
    case 'reflection': {
      const done = await sendReflection(sb, write, userId, signal);
      if (!write.answers?.length || done.status < 200 || done.status >= 300) return done;
      return sendAnswers(sb, write.answers, write.day, userId, signal);
    }
    case 'feedback': {
      const found = await sb
        .from('completions')
        .select('id')
        .eq('programme_item_id', write.itemId)
        .eq('scheduled_for', write.day)
        .abortSignal(signal)
        .maybeSingle<{ id: number }>();
      if (found.error) return answer(found);
      if (!found.data) return { status: 404 }; // the tick never made it: nothing to attach to
      const inserted = await sb
        .from('feedback')
        .insert({
          completion_id: found.data.id,
          client_id: userId,
          mood: write.mood,
          note: write.note,
          client_generated_id: write.id,
          // Sent only when true, so a feeling without a recorded note reads as before.
          ...(write.spoken ? { spoken: true } : {}),
        })
        .abortSignal(signal);
      if (inserted.error?.code !== '23505') return answer(inserted);
      // Feedback for this tick already exists (a replay, or another device): this one wins, but a
      // recorded note that went with the other is never taken back.
      return answer(
        await sb
          .from('feedback')
          .update({ mood: write.mood, note: write.note, ...(write.spoken ? { spoken: true } : {}) })
          .eq('completion_id', found.data.id)
          .abortSignal(signal),
      );
    }
  }
}

type ReflectionWrite = Extract<QueuedWrite, { kind: 'reflection' }>;

/**
 * One per week: change the week's reflection if there is one, otherwise add it. A second device
 * adding it meanwhile (23505) means it exists now: change that one. No mood and no words (only
 * check-in answers) means no reflection: any there was goes.
 */
async function sendReflection(
  sb: SupabaseClient,
  write: ReflectionWrite,
  userId: string,
  signal: AbortSignal,
): Promise<Answer> {
  if (write.mood === null && write.text === null)
    return answer(
      await sb
        .from('reflections')
        .delete()
        .eq('client_id', userId)
        .eq('week_start', write.day)
        .abortSignal(signal),
    );
  const fields = { mood: write.mood, text: write.text };
  const change = () =>
    sb
      .from('reflections')
      .update(fields)
      .eq('client_id', userId)
      .eq('week_start', write.day)
      .select('id')
      .abortSignal(signal);
  const changed = await change();
  if (changed.error || changed.data.length > 0) return answer(changed);
  const added = await sb
    .from('reflections')
    .insert({ client_id: userId, week_start: write.day, ...fields })
    .abortSignal(signal);
  if (added.error?.code !== '23505') return answer(added);
  return answer(await change());
}

/**
 * The week's check-in answers (DECISIONS 2026-12-30): those given in one upsert (the database copies
 * each question's words), then those cleared removed. Both can be sent again safely.
 */
async function sendAnswers(
  sb: SupabaseClient,
  answers: NonNullable<ReflectionWrite['answers']>,
  week: string,
  userId: string,
  signal: AbortSignal,
): Promise<Answer> {
  const given = answers.filter((a) => a.scale !== null || a.text !== null);
  const cleared = answers.filter((a) => a.scale === null && a.text === null).map((a) => a.question);
  if (given.length) {
    const up = await sb
      .from('checkin_answers')
      .upsert(
        given.map((a) => ({
          client_id: userId,
          week_start: week,
          question_id: a.question,
          scale: a.scale,
          answer: a.text,
        })),
        { onConflict: 'client_id,week_start,question_id' },
      )
      .abortSignal(signal);
    if (up.error || !cleared.length) return answer(up);
  }
  return answer(
    await sb
      .from('checkin_answers')
      .delete()
      .eq('client_id', userId)
      .eq('week_start', week)
      .in('question_id', cleared)
      .abortSignal(signal),
  );
}
