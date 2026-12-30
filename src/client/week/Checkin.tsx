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
  const ends = useId();
  return (
    <fieldset className="checkin-question" aria-describedby={ends}>
      <legend className="checkin-prompt">{question.prompt}</legend>
      <div className="moods checkin-scale">
        {POINTS.map((n) => (
          <button
            key={n}
            type="button"
            className="mood checkin-point"
            aria-pressed={value === n}
            aria-label={
              n === 1
                ? t('week.checkin.pointEnd', { n, word: question.lowLabel })
                : n === 5
                  ? t('week.checkin.pointEnd', { n, word: question.highLabel })
                  : t('week.checkin.point', { n })
            }
            onClick={() => {
              // Tapping the chosen one again clears it, as the week's feeling does.
              onChange(question.id, { scale: value === n ? null : n, text: '' });
            }}
          >
            <span className="checkin-num" aria-hidden="true">
              {n}
            </span>
          </button>
        ))}
      </div>
      <p id={ends} className="checkin-ends">
        <span>{t('week.checkin.low', { word: question.lowLabel })}</span>
        <span>{t('week.checkin.high', { word: question.highLabel })}</span>
      </p>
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
