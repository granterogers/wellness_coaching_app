import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ANSWER_MAX, type AnswerDraft, type CheckinQuestion } from '@/shared/checkin';

const POINTS = [1, 2, 3, 4, 5] as const;

/**
 * The coach's check-in questions in the week's reflection (DECISIONS 2026-12-30): a 1–5 scale with
 * its two end words, or a short answer. Part of the reflection's form; saved with it.
 */
export function CheckinFields({
  questions,
  answers,
  onChange,
}: {
  questions: readonly CheckinQuestion[];
  answers: Record<number, AnswerDraft>;
  onChange: (question: number, next: AnswerDraft) => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  if (questions.length === 0) return null;
  return (
    <div className="checkin" role="group" aria-labelledby={titleId}>
      <h3 id={titleId} className="field-label checkin-title">
        {t('week.checkin.title')}
      </h3>
      {questions.map((q) =>
        q.kind === 'scale' ? (
          <Scale key={q.id} question={q} draft={answers[q.id]} onChange={onChange} />
        ) : (
          <Words key={q.id} question={q} draft={answers[q.id]} onChange={onChange} />
        ),
      )}
    </div>
  );
}

function Scale({
  question,
  draft,
  onChange,
}: {
  question: CheckinQuestion;
  draft: AnswerDraft | undefined;
  onChange: (question: number, next: AnswerDraft) => void;
}) {
  const { t } = useTranslation();
  const value = draft?.scale ?? null;
  const name = useId();
  const low = useId();
  const high = useId();
  // One choice of five: native radios (arrow keys move the choice, as the system's do), each drawn
  // as a point of the row. Taking the answer back is its own control, shown once there is one.
  return (
    <fieldset className="checkin-question" aria-describedby={`${low} ${high}`}>
      <legend className="checkin-prompt">{question.prompt}</legend>
      <div className="moods checkin-scale">
        {POINTS.map((n) => (
          <label key={n} className="mood checkin-point press">
            <input
              type="radio"
              className="segment-input"
              name={name}
              value={n}
              checked={value === n}
              aria-label={
                n === 1
                  ? t('week.checkin.pointEnd', { n, word: question.lowLabel })
                  : n === 5
                    ? t('week.checkin.pointEnd', { n, word: question.highLabel })
                    : t('week.checkin.point', { n })
              }
              onChange={() => {
                onChange(question.id, { scale: n, text: '' });
              }}
            />
            <span className="checkin-num" aria-hidden="true">
              {n}
            </span>
          </label>
        ))}
      </div>
      <div className="checkin-ends">
        <span id={low}>{t('week.checkin.low', { word: question.lowLabel })}</span>
        <button
          type="button"
          className="btn btn-quiet checkin-clear"
          data-shown={value !== null}
          onClick={() => {
            onChange(question.id, { scale: null, text: '' });
          }}
        >
          {t('week.checkin.clear')}
        </button>
        <span id={high}>{t('week.checkin.high', { word: question.highLabel })}</span>
      </div>
    </fieldset>
  );
}

function Words({
  question,
  draft,
  onChange,
}: {
  question: CheckinQuestion;
  draft: AnswerDraft | undefined;
  onChange: (question: number, next: AnswerDraft) => void;
}) {
  const id = useId();
  return (
    <div className="checkin-question">
      <label htmlFor={id} className="checkin-prompt">
        {question.prompt}
      </label>
      <textarea
        id={id}
        className="field-input"
        rows={2}
        maxLength={ANSWER_MAX}
        value={draft?.text ?? ''}
        onChange={(e) => {
          onChange(question.id, { scale: null, text: e.target.value });
        }}
      />
    </div>
  );
}
