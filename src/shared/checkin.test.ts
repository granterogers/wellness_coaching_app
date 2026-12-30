import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { enqueue, type QueuedWrite } from './queue';
import { addDays, asLocalDate, type LocalDate } from './time';
import { applyWeekSent, reflectionView } from './week';
import {
  ANSWER_MAX,
  LABEL_MAX,
  MAX_QUESTIONS,
  PROMPT_MAX,
  SUGGESTIONS,
  answered,
  answersToSend,
  answersView,
  answerWrite,
  applyAnswersSent,
  briefCheckin,
  checkinSeries,
  questionToSave,
  sameAnswers,
  scaleSummary,
  type AnswerWrite,
  type CheckinAnswer,
  type CheckinQuestion,
} from './checkin';

const mon = asLocalDate('2026-11-02');
const sleep: CheckinQuestion = {
  id: 1,
  kind: 'scale',
  prompt: 'Sleep?',
  lowLabel: 'Poorly',
  highLabel: 'Well',
};
const word: CheckinQuestion = { id: 2, kind: 'text', prompt: 'Anything?', lowLabel: null, highLabel: null };
const questions = [sleep, word];

let nextId = 100;
const ans = (
  q: CheckinQuestion | null,
  week: LocalDate,
  over: Partial<CheckinAnswer> = {},
): CheckinAnswer => ({
  id: nextId++,
  questionId: q?.id ?? null,
  weekStart: week,
  kind: q?.kind ?? 'scale',
  prompt: q?.prompt ?? 'Gone?',
  lowLabel: q?.lowLabel ?? null,
  highLabel: q?.highLabel ?? null,
  scale: (q?.kind ?? 'scale') === 'scale' ? 3 : null,
  answer: (q?.kind ?? 'scale') === 'text' ? 'Busy' : null,
  ...over,
});
const reflection = (
  id: string,
  day: LocalDate,
  answers?: AnswerWrite[],
): Extract<QueuedWrite, { kind: 'reflection' }> => ({
  kind: 'reflection',
  id,
  day,
  mood: null,
  text: null,
  ...(answers ? { answers } : {}),
});

describe('limits', () => {
  it('match the database', () => {
    expect([MAX_QUESTIONS, PROMPT_MAX, LABEL_MAX, ANSWER_MAX]).toEqual([3, 140, 30, 500]);
  });

  it('offers scale and text suggestions', () => {
    expect(new Set(SUGGESTIONS.map((s) => s.kind))).toEqual(new Set(['scale', 'text']));
  });
});

describe('questionToSave', () => {
  it('trims and keeps end words only for a scale', () => {
    expect(
      questionToSave({ kind: 'scale', prompt: ' Sleep? ', lowLabel: ' Bad ', highLabel: 'Good' }),
    ).toEqual({
      kind: 'scale',
      prompt: 'Sleep?',
      low_label: 'Bad',
      high_label: 'Good',
    });
    expect(questionToSave({ kind: 'text', prompt: 'Why?', lowLabel: 'x', highLabel: 'y' })).toEqual({
      kind: 'text',
      prompt: 'Why?',
      low_label: null,
      high_label: null,
    });
  });

  it('refuses what the database would', () => {
    expect(questionToSave({ kind: 'text', prompt: '   ', lowLabel: '', highLabel: '' })).toBeNull();
    expect(questionToSave({ kind: 'text', prompt: 'x'.repeat(141), lowLabel: '', highLabel: '' })).toBeNull();
    expect(questionToSave({ kind: 'scale', prompt: 'Sleep?', lowLabel: '', highLabel: 'Good' })).toBeNull();
    expect(questionToSave({ kind: 'scale', prompt: 'Sleep?', lowLabel: 'Bad', highLabel: ' ' })).toBeNull();
    expect(
      questionToSave({ kind: 'scale', prompt: 'S', lowLabel: 'x'.repeat(31), highLabel: 'G' }),
    ).toBeNull();
    expect(
      questionToSave({ kind: 'scale', prompt: 'S', lowLabel: 'B', highLabel: 'x'.repeat(31) }),
    ).toBeNull();
  });

  it('counts characters, not UTF-16 units', () => {
    expect(
      questionToSave({ kind: 'text', prompt: '🌙'.repeat(140), lowLabel: '', highLabel: '' }),
    ).not.toBeNull();
  });
});

describe('the client’s answers', () => {
  it('shows the server’s for this week, for questions asked now', () => {
    const server = [
      ans(sleep, mon, { scale: 4 }),
      ans(word, addDays(mon, -7), { answer: 'Old' }),
      ans(null, mon),
    ];
    expect(answersView(questions, server, [], mon)).toEqual({ 1: { scale: 4, text: '' } });
    expect(answersView([word], server, [], mon)).toEqual({});
  });

  it('lays a waiting reflection’s answers over them, a cleared one taking it away', () => {
    const server = [ans(sleep, mon, { scale: 4 }), ans(word, mon, { answer: 'Busy' })];
    const queue = [
      reflection('r', mon, [
        { question: 1, scale: null, text: null },
        { question: 2, scale: null, text: 'Calmer' },
      ]),
      reflection('other week', addDays(mon, 7), [{ question: 1, scale: 1, text: null }]),
      reflection('no answers', mon),
      { kind: 'rest', id: 'x', day: mon } as QueuedWrite,
    ];
    expect(answersView(questions, server, queue, mon)).toEqual({ 2: { scale: null, text: 'Calmer' } });
  });

  it('makes a write for each kind', () => {
    expect(answerWrite(sleep, { scale: 2, text: 'ignored' })).toEqual({ question: 1, scale: 2, text: null });
    expect(answerWrite(sleep, undefined)).toEqual({ question: 1, scale: null, text: null });
    expect(answerWrite(word, { scale: 5, text: '  Busy ' })).toEqual({
      question: 2,
      scale: null,
      text: 'Busy',
    });
    expect(answerWrite(word, { scale: null, text: '   ' })).toEqual({ question: 2, scale: null, text: null });
    expect(answered(word, { scale: null, text: ' ' })).toBe(false);
    expect(answered(sleep, { scale: 1, text: '' })).toBe(true);
  });

  it('compares answers by what they would send', () => {
    expect(
      sameAnswers(questions, { 2: { scale: null, text: 'a ' } }, { 2: { scale: null, text: 'a' } }),
    ).toBe(true);
    expect(sameAnswers(questions, { 1: { scale: 1, text: '' } }, {})).toBe(false);
    expect(sameAnswers([], { 1: { scale: 1, text: '' } }, {})).toBe(true);
  });

  it('applies a sent reflection to the cached week', () => {
    const before = ans(sleep, mon, { id: 7, scale: 2 });
    const kept = ans(word, addDays(mon, -7));
    const write = reflection('r', mon, [
      { question: 1, scale: 5, text: null },
      { question: 2, scale: null, text: 'New' },
      { question: 9, scale: 1, text: null },
    ]);
    const next = applyAnswersSent([before, kept], questions, write, mon);
    expect(next).toHaveLength(3);
    expect(next.find((a) => a.questionId === 1)).toMatchObject({ id: 7, scale: 5, prompt: 'Sleep?' });
    expect(next.find((a) => a.questionId === 2 && a.weekStart === mon)).toMatchObject({
      answer: 'New',
      kind: 'text',
    });
    const cleared = applyAnswersSent(
      next,
      questions,
      reflection('c', mon, [{ question: 1, scale: null, text: null }]),
      mon,
    );
    expect(cleared.some((a) => a.questionId === 1)).toBe(false);
    // Other writes, other weeks and reflections without answers change nothing.
    for (const w of [
      reflection('n', mon),
      reflection('o', addDays(mon, 7), [{ question: 1, scale: 1, text: null }]),
    ])
      expect(applyAnswersSent([before], questions, w, mon)).toEqual([before]);
    expect(applyAnswersSent([before], questions, { kind: 'rest', id: 'x', day: mon }, mon)).toEqual([before]);
  });

  it('keeps an earlier waiting reflection’s answers the next one doesn’t name', () => {
    const q = enqueue(
      [
        reflection('a', mon, [
          { question: 1, scale: 2, text: null },
          { question: 2, scale: null, text: 'x' },
        ]),
      ],
      reflection('b', mon, [{ question: 2, scale: null, text: 'y' }]),
    );
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({
      id: 'b',
      answers: [
        { question: 1, scale: 2, text: null },
        { question: 2, scale: null, text: 'y' },
      ],
    });
    expect(enqueue([reflection('a', mon)], reflection('b', mon))).toEqual([reflection('b', mon)]);
  });

  it('the latest answers to a question win, however writes are folded (property)', () => {
    const arbWrite = fc.record({
      question: fc.constantFrom(1, 2),
      scale: fc.option(fc.integer({ min: 1, max: 5 }), { nil: null }),
      text: fc.option(fc.constantFrom('a', 'b'), { nil: null }),
    });
    fc.assert(
      fc.property(fc.array(fc.array(arbWrite, { maxLength: 3 }), { maxLength: 6 }), (writes) => {
        let q: QueuedWrite[] = [];
        writes.forEach((answers, i) => {
          q = enqueue(q, reflection(String(i), mon, answers));
        });
        const view = answersView(questions, [], q, mon);
        for (const id of [1, 2]) {
          const last = writes
            .flat()
            .filter((a) => a.question === id)
            .at(-1);
          if (!last || (last.scale === null && last.text === null)) expect(view[id]).toBeUndefined();
          else expect(view[id]).toEqual({ scale: last.scale, text: last.text ?? '' });
        }
      }),
    );
  });
});

describe('the coach’s view', () => {
  it('groups by question: asked now first, then removed ones by their words, latest first', () => {
    const w = (n: number) => addDays(mon, 7 * n);
    const series = checkinSeries(
      [sleep, word],
      [
        ans(sleep, w(1), { scale: 4 }),
        ans(sleep, w(0), { scale: 2, prompt: 'How did you sleep?' }),
        ans(null, w(0), { prompt: 'Old A', kind: 'text', scale: null, answer: 'x' }),
        ans(null, w(2), { prompt: 'Old B' }),
        ans(null, w(1), { prompt: 'Old A', kind: 'text', scale: null, answer: 'y' }),
      ],
    );
    expect(series.map((s) => [s.questionId, s.prompt, s.weeks.length])).toEqual([
      [1, 'Sleep?', 2],
      [2, 'Anything?', 0],
      [null, 'Old B', 1],
      [null, 'Old A', 2],
    ]);
    expect(series[0]?.weeks).toEqual([
      { weekStart: w(0), scale: 2, answer: null, asked: 'How did you sleep?' },
      { weekStart: w(1), scale: 4, answer: null, asked: null },
    ]);
  });

  it('a removed question with an answer whose words changed later takes the latest words', () => {
    const series = checkinSeries(
      [],
      [
        ans(null, mon, { id: 1, prompt: 'Gone?', lowLabel: 'a' }),
        ans(null, addDays(mon, 7), { prompt: 'Gone?', lowLabel: 'b' }),
      ],
    );
    expect(series).toHaveLength(1);
    expect(series[0]?.lowLabel).toBe('b');
  });

  it('sums up a scale', () => {
    expect(scaleSummary({ weeks: [] })).toEqual({ latest: null, previous: null, average: null });
    expect(
      scaleSummary({
        weeks: [
          { weekStart: mon, scale: 2, answer: null, asked: null },
          { weekStart: addDays(mon, 7), scale: null, answer: null, asked: null },
          { weekStart: addDays(mon, 14), scale: 5, answer: null, asked: null },
        ],
      }),
    ).toEqual({ latest: 5, previous: 2, average: 3.5 });
  });

  it('the average sits between the lowest and highest answer (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 1, maxLength: 12 }), (values) => {
        const s = scaleSummary({
          weeks: values.map((v, i) => ({
            weekStart: addDays(mon, 7 * i),
            scale: v,
            answer: null,
            asked: null,
          })),
        });
        expect(s.latest).toBe(values.at(-1));
        expect(s.average).toBeGreaterThanOrEqual(Math.min(...values));
        expect(s.average).toBeLessThanOrEqual(Math.max(...values));
      }),
    );
  });
});

describe('the brief', () => {
  const today = addDays(mon, 30);
  it('takes the latest week answered in the last four, each scale with the week before’s', () => {
    const latest = addDays(mon, 28);
    const c = briefCheckin(
      [
        ans(sleep, mon, { scale: 2 }),
        ans(sleep, addDays(mon, 14), { scale: null, kind: 'scale' }),
        ans(word, latest, { answer: 'Tired' }),
        ans(sleep, latest, { scale: 4 }),
        ans(sleep, addDays(latest, -7), { scale: 3 }),
        ans(null, latest, { prompt: 'Gone?', scale: 1 }),
        ans(null, mon, { prompt: 'Gone?', scale: 3 }),
        ans(sleep, addDays(today, 7), { scale: 1 }),
      ],
      today,
    );
    expect(c?.weekStart).toBe(latest);
    expect(c?.rows.map((r) => [r.prompt, r.scale, r.answer, r.previous])).toEqual([
      ['Sleep?', 4, null, 3],
      ['Anything?', null, 'Tired', null],
      // Its earlier answer was four weeks before: not the week before.
      ['Gone?', 1, null, null],
    ]);
  });

  it('says nothing with no answer in the last four weeks', () => {
    expect(briefCheckin([], today)).toBeNull();
    expect(briefCheckin([ans(sleep, addDays(today, -40))], today)).toBeNull();
  });
});

describe('the week once a reflection with answers is sent', () => {
  const data = { weekStart: mon, items: [], reflection: { mood: 3, text: 'x' } };
  it('holds no reflection once its mood and words were emptied', () => {
    expect(
      applyWeekSent(data, reflection('r', mon, [{ question: 1, scale: 2, text: null }])).reflection,
    ).toBeNull();
  });

  it('keeps the reflection as it was when only answers changed', () => {
    const only: QueuedWrite = {
      ...reflection('r', mon, [{ question: 1, scale: 2, text: null }]),
      answersOnly: true,
    };
    expect(applyWeekSent(data, only).reflection).toEqual({ mood: 3, text: 'x' });
    // Waiting, it leaves the reflection shown as it is, and counts as waiting.
    expect(reflectionView({ mood: 3, text: 'x' }, [only], mon)).toEqual({
      mood: 3,
      text: 'x',
      saved: true,
      queued: true,
    });
    expect(reflectionView(null, [only], mon)).toMatchObject({ saved: false, queued: true });
    // An emptied one, waiting, shows none.
    expect(reflectionView({ mood: 3, text: 'x' }, [reflection('e', mon)], mon)).toMatchObject({
      mood: null,
      saved: false,
    });
  });
});

describe('answers the coach changed after they were given', () => {
  const reworded: CheckinQuestion = { ...sleep, prompt: 'Did you sleep well?' };
  const nowText: CheckinQuestion = { ...sleep, kind: 'text', lowLabel: null, highLabel: null };

  it('aren’t shown on the form, so a save never sends them back or clears them', () => {
    for (const q of [reworded, nowText]) {
      const stored = [ans(sleep, mon, { scale: 2 })];
      const shown = answersView([q, word], stored, [], mon);
      expect(shown[q.id]).toBeUndefined();
      // The client changes only the other answer: only that one is sent.
      const drafts = { ...shown, [word.id]: { scale: null, text: 'Busy week' } };
      expect(answersToSend([q, word], drafts, shown)).toEqual([
        { question: word.id, scale: null, text: 'Busy week' },
      ]);
    }
  });

  it('a stored answer to the question as it still reads is shown and left alone unless changed', () => {
    const stored = [ans(sleep, mon, { scale: 2 }), ans(word, mon, { answer: 'Fine' })];
    const shown = answersView(questions, stored, [], mon);
    expect(answersToSend(questions, shown, shown)).toEqual([]);
    expect(answersToSend(questions, { ...shown, [sleep.id]: { scale: 4, text: '' } }, shown)).toEqual([
      { question: sleep.id, scale: 4, text: null },
    ]);
    expect(answersToSend(questions, { ...shown, [word.id]: { scale: null, text: '  ' } }, shown)).toEqual([
      { question: word.id, scale: null, text: null },
    ]);
  });
});

describe('folding an answers-only reflection', () => {
  const only = (id: string, answers: AnswerWrite[]): QueuedWrite => ({
    ...reflection(id, mon, answers),
    answersOnly: true,
  });
  it('into a waiting reflection keeps that one’s mood and words, and sends them', () => {
    const was: QueuedWrite = { ...reflection('a', mon), mood: 4, text: 'Good' };
    const [w] = enqueue([was], only('b', [{ question: 1, scale: 2, text: null }]));
    expect(w).toEqual({
      kind: 'reflection',
      id: 'b',
      day: mon,
      mood: 4,
      text: 'Good',
      answers: [{ question: 1, scale: 2, text: null }],
    });
  });

  it('into another answers-only one stays answers-only; a whole one after it replaces it', () => {
    const [w] = enqueue(
      [only('a', [{ question: 1, scale: 2, text: null }])],
      only('b', [{ question: 2, scale: null, text: 'x' }]),
    );
    expect(w).toMatchObject({ id: 'b', answersOnly: true, answers: [{ question: 1 }, { question: 2 }] });
    const [v] = enqueue([w as QueuedWrite], { ...reflection('c', mon), mood: 3 });
    expect(v).toMatchObject({ id: 'c', mood: 3, answers: [{ question: 1 }, { question: 2 }] });
    expect(v).not.toHaveProperty('answersOnly');
  });
});
