// Weekly check-in questions (DECISIONS 2026-12-30): the coach chooses up to three questions for a
// client, each a 1–5 scale with a word for each end or a short text answer, and the client answers
// them in the week's reflection. Each answer keeps the question's words as it was answered, so a
// question the coach rewords or removes never rewrites history. Pure: what the client's form shows
// (waiting writes laid over the server's answers), what a save sends, and what the coach reads
// (scales as a quiet trend, text as a list, the brief's latest week).
import type { QueuedWrite } from './queue';
import { addDays, type LocalDate } from './time';

export type CheckinKind = 'scale' | 'text';

/** The most questions a coach asks one client (the database holds the same limit). */
export const MAX_QUESTIONS = 3;
/** Lengths the database allows, in characters. */
export const PROMPT_MAX = 140;
export const LABEL_MAX = 30;
export const ANSWER_MAX = 500;

/** A question as the coach set it. */
export interface CheckinQuestion {
  id: number;
  kind: CheckinKind;
  prompt: string;
  lowLabel: string | null;
  highLabel: string | null;
}

/** An answer, with the question's words as it was answered. */
export interface CheckinAnswer {
  id: number;
  /** Null once the coach removed the question. */
  questionId: number | null;
  weekStart: LocalDate;
  kind: CheckinKind;
  prompt: string;
  lowLabel: string | null;
  highLabel: string | null;
  scale: number | null;
  answer: string | null;
}

/** What a reflection write carries for one question: no scale and no words clears the answer. */
export interface AnswerWrite {
  question: number;
  scale: number | null;
  text: string | null;
}

/** One question's answer on the client's form. */
export interface AnswerDraft {
  scale: number | null;
  text: string;
}

/** The starting points the coach can pick from (their words are in the coach's strings). */
export const SUGGESTIONS = [
  { key: 'sleep', kind: 'scale' },
  { key: 'stress', kind: 'scale' },
  { key: 'energy', kind: 'scale' },
  { key: 'win', kind: 'text' },
  { key: 'hard', kind: 'text' },
] as const satisfies readonly { key: string; kind: CheckinKind }[];

/** A question's words, trimmed, as the coach would save them; null while it can't be saved. */
export function questionToSave(q: {
  kind: CheckinKind;
  prompt: string;
  lowLabel: string;
  highLabel: string;
}): { kind: CheckinKind; prompt: string; low_label: string | null; high_label: string | null } | null {
  const prompt = q.prompt.trim();
  const low = q.lowLabel.trim();
  const high = q.highLabel.trim();
  if (!prompt || Array.from(prompt).length > PROMPT_MAX) return null;
  if (q.kind === 'text') return { kind: 'text', prompt, low_label: null, high_label: null };
  if (!low || !high || Array.from(low).length > LABEL_MAX || Array.from(high).length > LABEL_MAX) return null;
  return { kind: 'scale', prompt, low_label: low, high_label: high };
}

const draftOf = (a: { scale: number | null; text: string | null }): AnswerDraft => ({
  scale: a.scale,
  text: a.text ?? '',
});

/**
 * This week's answer to each question: a waiting reflection's (the latest that carried answers for
 * the week), else the server's. Only for the questions asked now; nothing for one not answered. A
 * stored answer to a question that has since changed its kind or words answered something else: it
 * isn't shown, so the form never sends it back over the words it answered, or clears it.
 */
export function answersView(
  questions: readonly CheckinQuestion[],
  server: readonly CheckinAnswer[],
  queue: readonly QueuedWrite[],
  weekStart: LocalDate,
): Record<number, AnswerDraft> {
  const shown = new Map<number, AnswerDraft>();
  const asked = new Map(questions.map((q) => [q.id, q]));
  for (const a of server) {
    const q = a.questionId === null ? undefined : asked.get(a.questionId);
    if (a.weekStart === weekStart && q && q.kind === a.kind && q.prompt === a.prompt)
      shown.set(q.id, draftOf({ scale: a.scale, text: a.answer }));
  }
  for (const w of queue) {
    if (w.kind !== 'reflection' || w.day !== weekStart || !w.answers) continue;
    for (const a of w.answers) {
      if (a.scale === null && a.text === null) shown.delete(a.question);
      else shown.set(a.question, draftOf(a));
    }
  }
  return Object.fromEntries(
    questions.flatMap((q) => {
      const d = shown.get(q.id);
      return d ? [[q.id, d] as const] : [];
    }),
  );
}

/** The answer a draft makes for its question's kind: a number for a scale, trimmed words otherwise. */
export function answerWrite(question: CheckinQuestion, draft: AnswerDraft | undefined): AnswerWrite {
  if (question.kind === 'scale') return { question: question.id, scale: draft?.scale ?? null, text: null };
  const text = (draft?.text ?? '').trim();
  return { question: question.id, scale: null, text: text ? text : null };
}

/**
 * The answers a save sends: each one that differs from what's shown as saved (given, changed, or
 * taken back). A question left as it was sends nothing, so nothing stored is rewritten.
 */
export function answersToSend(
  questions: readonly CheckinQuestion[],
  drafts: Record<number, AnswerDraft>,
  saved: Record<number, AnswerDraft>,
): AnswerWrite[] {
  return questions.flatMap((q) => {
    const now = answerWrite(q, drafts[q.id]);
    const was = answerWrite(q, saved[q.id]);
    return now.scale === was.scale && now.text === was.text ? [] : [now];
  });
}

/** Whether a draft answers its question at all. */
export function answered(question: CheckinQuestion, draft: AnswerDraft | undefined): boolean {
  const w = answerWrite(question, draft);
  return w.scale !== null || w.text !== null;
}

/** Whether two sets of answers say the same for these questions. */
export function sameAnswers(
  questions: readonly CheckinQuestion[],
  a: Record<number, AnswerDraft>,
  b: Record<number, AnswerDraft>,
): boolean {
  return questions.every((q) => {
    const x = answerWrite(q, a[q.id]);
    const y = answerWrite(q, b[q.id]);
    return x.scale === y.scale && x.text === y.text;
  });
}

/**
 * The cached week once a reflection write landed: its answers replace what the server had for the
 * week (cleared ones go), keeping the words of the questions asked.
 */
export function applyAnswersSent(
  answers: readonly CheckinAnswer[],
  questions: readonly CheckinQuestion[],
  write: QueuedWrite,
  weekStart: LocalDate,
): CheckinAnswer[] {
  if (write.kind !== 'reflection' || write.day !== weekStart || !write.answers) return [...answers];
  let next = [...answers];
  for (const a of write.answers) {
    const before = next.find((x) => x.weekStart === weekStart && x.questionId === a.question);
    next = next.filter((x) => x !== before);
    const q = questions.find((x) => x.id === a.question);
    if (!q || (a.scale === null && a.text === null)) continue;
    next.push({
      id: before?.id ?? -a.question,
      questionId: q.id,
      weekStart,
      kind: q.kind,
      prompt: q.prompt,
      lowLabel: q.lowLabel,
      highLabel: q.highLabel,
      scale: a.scale,
      answer: a.text,
    });
  }
  return next;
}

/** One question's answers over the weeks, for the coach. */
export interface CheckinSeries {
  /** The question asked now, or null for one the coach removed. */
  questionId: number | null;
  kind: CheckinKind;
  /** The words as asked now (or, once removed, as last answered). */
  prompt: string;
  lowLabel: string | null;
  highLabel: string | null;
  /** Oldest first. `asked` is set where the question read differently that week. */
  weeks: { weekStart: LocalDate; scale: number | null; answer: string | null; asked: string | null }[];
}

const seriesKey = (a: { questionId: number | null; kind: CheckinKind; prompt: string }) =>
  a.questionId === null ? `${a.kind}:${a.prompt}` : `#${String(a.questionId)}`;

/**
 * The answers grouped by question, for the coach's client page: the questions asked now first (in
 * their order, answered or not), then removed ones, latest answered first. Answers to a removed
 * question group by the words they answered.
 */
export function checkinSeries(
  questions: readonly CheckinQuestion[],
  answers: readonly CheckinAnswer[],
): CheckinSeries[] {
  const groups = new Map<string, CheckinSeries>();
  for (const q of questions)
    groups.set(seriesKey({ questionId: q.id, kind: q.kind, prompt: q.prompt }), {
      questionId: q.id,
      kind: q.kind,
      prompt: q.prompt,
      lowLabel: q.lowLabel,
      highLabel: q.highLabel,
      weeks: [],
    });
  const sorted = [...answers].sort((a, b) => a.weekStart.localeCompare(b.weekStart) || a.id - b.id);
  for (const a of sorted) {
    const key = seriesKey(a);
    let g = groups.get(key);
    if (!g) {
      // A question the coach removed, or one this page no longer lists: titled by its latest words.
      g = {
        questionId: null,
        kind: a.kind,
        prompt: a.prompt,
        lowLabel: a.lowLabel,
        highLabel: a.highLabel,
        weeks: [],
      };
      groups.set(key, g);
    }
    if (g.questionId === null) {
      g.prompt = a.prompt;
      g.lowLabel = a.lowLabel;
      g.highLabel = a.highLabel;
    }
    // The words it answered, kept until the title is settled below.
    g.weeks.push({ weekStart: a.weekStart, scale: a.scale, answer: a.answer, asked: a.prompt });
  }
  for (const g of groups.values())
    g.weeks = g.weeks.map((w) => ({ ...w, asked: w.asked === g.prompt ? null : w.asked }));
  const now = [...groups.values()].filter((g) => g.questionId !== null);
  const gone = [...groups.values()]
    .filter((g) => g.questionId === null)
    .sort((a, b) => (b.weeks.at(-1)?.weekStart ?? '').localeCompare(a.weeks.at(-1)?.weekStart ?? ''));
  return [...now, ...gone];
}

/** A scale's answers in brief: the latest, the one before it, and the average of all, or nulls. */
export function scaleSummary(series: Pick<CheckinSeries, 'weeks'>): {
  latest: number | null;
  previous: number | null;
  average: number | null;
} {
  const values = series.weeks.map((w) => w.scale).filter((v): v is number => v !== null);
  if (values.length === 0) return { latest: null, previous: null, average: null };
  const average = values.reduce((s, v) => s + v, 0) / values.length;
  return { latest: values.at(-1) ?? null, previous: values.at(-2) ?? null, average };
}

/** The brief's check-in: the latest week answered in the last four, each answer with the one before. */
export interface BriefCheckin {
  weekStart: LocalDate;
  rows: {
    /** The answer's id. */
    id: number;
    kind: CheckinKind;
    prompt: string;
    lowLabel: string | null;
    highLabel: string | null;
    scale: number | null;
    answer: string | null;
    /** The same question's scale answer the week before, for comparison. */
    previous: number | null;
  }[];
}

/**
 * The pre-session brief's check-in: the answers of the latest week with any, among the weeks that
 * overlap the last four (as the brief's reflection), the questions in the order they were asked;
 * each scale with the same question's answer the week before, if there was one. Null with none.
 */
export function briefCheckin(answers: readonly CheckinAnswer[], today: LocalDate): BriefCheckin | null {
  const from = addDays(today, -27 - 6);
  const recent = answers.filter((a) => a.weekStart <= today && a.weekStart >= from);
  const weekStart = recent
    .map((a) => a.weekStart)
    .sort()
    .at(-1);
  if (weekStart === undefined) return null;
  const rows = recent
    .filter((a) => a.weekStart === weekStart)
    .sort((a, b) => (a.questionId ?? Infinity) - (b.questionId ?? Infinity) || a.id - b.id)
    .map((a) => {
      const before = addDays(weekStart, -7);
      const earlier = answers
        .filter(
          (b) =>
            b.weekStart === before &&
            b.scale !== null &&
            (a.questionId !== null
              ? b.questionId === a.questionId
              : b.questionId === null && b.prompt === a.prompt),
        )
        .at(0);
      return {
        id: a.id,
        kind: a.kind,
        prompt: a.prompt,
        lowLabel: a.lowLabel,
        highLabel: a.highLabel,
        scale: a.scale,
        answer: a.answer,
        previous: a.kind === 'scale' ? (earlier?.scale ?? null) : null,
      };
    });
  return { weekStart, rows };
}
