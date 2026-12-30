import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import {
  LABEL_MAX,
  MAX_QUESTIONS,
  PROMPT_MAX,
  SUGGESTIONS,
  checkinSeries,
  questionToSave,
  scaleSummary,
  type CheckinKind,
  type CheckinQuestion,
  type CheckinSeries,
} from '@/shared/checkin';
import type { LinkStatus } from '@/shared/flags';
import { daysBetween, isoWeekStart, type LocalDate } from '@/shared/time';
import { Button } from '@/ui/Button';
import { Segmented } from '@/ui/Segmented';
import { Skeleton } from '@/ui/States';
import { dayFormat } from './ClientDetail';
import { isFull, useCheckin, useRemoveQuestion, useSaveQuestion } from './checkin';
import en from '../locales/en.json';
import es from '../locales/es.json';

// The suggestions in the client's language, whichever the coach's is: read from the coach's strings
// (already in this chunk), as the other language's bundle may not have loaded.
const SUGGESTED = { en: en.checkin.suggest, es: es.checkin.suggest };

interface Draft {
  kind: CheckinKind;
  prompt: string;
  lowLabel: string;
  highLabel: string;
}
const EMPTY: Draft = { kind: 'scale', prompt: '', lowLabel: '', highLabel: '' };

/**
 * Weekly check-in questions (DECISIONS 2026-12-30): up to three the coach asks this client in their
 * weekly reflection, written in the client's language, and their answers week by week (a scale as
 * a quiet line, short answers as a list). Questions are changed while coaching is open; answers show
 * only where the coach may read the client's logs.
 */
export function CheckinSection({
  clientId,
  status,
  seesLogs,
  since,
  today,
}: {
  clientId: string;
  status: LinkStatus;
  seesLogs: boolean;
  /** The first day of the page's twelve weeks. */
  since: LocalDate;
  /** Their last day (today, or the day coaching ended). */
  today: LocalDate;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const open = status === 'invited' || status === 'active' || status === 'paused';
  const checkin = useCheckin(clientId, since);
  // One question at a time is edited: null for none, 'new' for the add form, or a question's id.
  const [editing, setEditing] = useState<number | 'new' | null>(null);

  let body;
  if (checkin.isPending) body = <Skeleton lines={2} label={t('coach.checkin.loading')} />;
  else if (checkin.isError)
    body = (
      <div className="client-points-error">
        <p className="client-sub">{t('coach.checkin.loadFailed')}</p>
        <Button
          variant="quiet"
          onClick={() =>
            void checkin.refetch().then((r) => {
              if (r.isSuccess) heading.current?.focus();
            })
          }
        >
          {t('coach.retry')}
        </Button>
      </div>
    );
  else {
    const { questions, answers, locale } = checkin.data;
    const series = checkinSeries(questions, answers);
    body = (
      <>
        <p className="client-sub">
          {open
            ? t('coach.checkin.intro', { language: t(`coach.checkin.language.${locale}`) })
            : t('coach.checkin.readOnly')}
        </p>
        {questions.length === 0 && !open && <p className="client-sub">{t('coach.checkin.none')}</p>}
        {series.length > 0 && !seesLogs && <p className="client-sub">{t('coach.checkin.notShared')}</p>}
        {series.length > 0 && (
          <ul className="checkin-list">
            {series.map((s) =>
              s.questionId !== null && editing === s.questionId ? (
                <li key={`q${String(s.questionId)}`} className="checkin-item">
                  <QuestionForm
                    clientId={clientId}
                    locale={locale}
                    question={questions.find((q) => q.id === s.questionId) ?? null}
                    onDone={() => {
                      setEditing(null);
                    }}
                  />
                </li>
              ) : (
                <SeriesItem
                  key={s.questionId === null ? `gone:${s.kind}:${s.prompt}` : `q${String(s.questionId)}`}
                  series={s}
                  clientId={clientId}
                  open={open && editing === null}
                  seesLogs={seesLogs}
                  window={{ from: since, to: today }}
                  heading={heading}
                  onEdit={() => {
                    setEditing(s.questionId);
                  }}
                />
              ),
            )}
          </ul>
        )}
        {open &&
          (editing === 'new' ? (
            <QuestionForm
              clientId={clientId}
              locale={locale}
              question={null}
              onDone={() => {
                setEditing(null);
              }}
            />
          ) : questions.length < MAX_QUESTIONS ? (
            <Button
              variant="secondary"
              disabled={editing !== null}
              onClick={() => {
                setEditing('new');
              }}
            >
              {t('coach.checkin.add')}
            </Button>
          ) : (
            <p className="client-sub">{t('coach.checkin.full', { count: MAX_QUESTIONS })}</p>
          ))}
      </>
    );
  }

  return (
    <section className="client-section client-checkin" aria-labelledby={titleId}>
      <h2 id={titleId} ref={heading} tabIndex={-1} className="client-label">
        {t('coach.checkin.title')}
      </h2>
      {body}
    </section>
  );
}

/** A question asked now (or one removed, with its answers), and its answers over the weeks. */
function SeriesItem({
  series,
  clientId,
  open,
  seesLogs,
  window,
  heading,
  onEdit,
}: {
  series: CheckinSeries;
  clientId: string;
  open: boolean;
  seesLogs: boolean;
  window: { from: LocalDate; to: LocalDate };
  heading: React.RefObject<HTMLHeadingElement | null>;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const remove = useRemoveQuestion(clientId);
  const [confirming, setConfirming] = useState(false);
  const promptId = useId();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) keep.current?.focus();
  }, [confirming]);
  const asked = series.questionId !== null;
  return (
    <li className="checkin-item">
      <div className="client-note-head">
        <p id={promptId} className="checkin-q">
          {series.prompt}
          <span className="client-sub checkin-kind">
            {' '}
            {series.kind === 'scale'
              ? t('coach.checkin.scaleEnds', { low: series.lowLabel, high: series.highLabel })
              : t('coach.checkin.kindText')}
            {!asked && ` · ${t('coach.checkin.removed')}`}
          </span>
        </p>
        {asked && open && !confirming && (
          <span className="checkin-actions">
            <Button variant="quiet" aria-describedby={promptId} onClick={onEdit}>
              {t('coach.checkin.edit')}
            </Button>
            <Button
              variant="quiet"
              aria-describedby={promptId}
              onClick={() => {
                setConfirming(true);
              }}
            >
              {t('coach.checkin.remove')}
            </Button>
          </span>
        )}
      </div>
      {asked && confirming && (
        <div
          className="client-notes-actions checkin-confirm"
          role="group"
          aria-label={t('coach.checkin.removeAsk')}
        >
          <p className="checkin-confirm-ask">{t('coach.checkin.removeAsk')}</p>
          <Button
            variant="quiet"
            loading={remove.isPending}
            onClick={() => {
              if (series.questionId === null) return;
              remove.mutate(series.questionId, { onSuccess: () => heading.current?.focus() });
            }}
          >
            {t('coach.checkin.removeYes')}
          </Button>
          <Button
            ref={keep}
            variant="quiet"
            disabled={remove.isPending}
            onClick={() => {
              setConfirming(false);
              remove.reset();
            }}
          >
            {t('coach.checkin.removeNo')}
          </Button>
        </div>
      )}
      {remove.isError && (
        <span role="alert" className="client-points-alert">
          {t('coach.checkin.removeFailed')}
        </span>
      )}
      {seesLogs &&
        (series.weeks.length === 0 ? (
          <p className="client-sub">{t('coach.checkin.noAnswers')}</p>
        ) : series.kind === 'scale' ? (
          <ScaleAnswers series={series} window={window} />
        ) : (
          <TextAnswers series={series} />
        ))}
    </li>
  );
}

const TREND_W = 220;
const TREND_H = 44;
const TREND_PAD = 6;

/**
 * A scale's answers: the latest and the average in words, and a quiet line over the page's weeks,
 * each answer at its own week, so a week not answered is a gap; the first and last weeks beneath.
 */
function ScaleAnswers({
  series,
  window,
}: {
  series: CheckinSeries;
  window: { from: LocalDate; to: LocalDate };
}) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const week = dayFormat(locale, { day: 'numeric', month: 'short' });
  const s = scaleSummary(series);
  const first = isoWeekStart(window.from);
  const last = isoWeekStart(window.to);
  const span = Math.max(1, daysBetween(first, last) / 7);
  const at = (w: LocalDate) => daysBetween(first, w) / 7;
  const points = series.weeks.filter(
    (w): w is typeof w & { scale: number } => w.scale !== null && w.weekStart >= first && w.weekStart <= last,
  );
  const x = (w: LocalDate) => TREND_PAD + (at(w) / span) * (TREND_W - 2 * TREND_PAD);
  const y = (v: number) => TREND_PAD + ((5 - v) / 4) * (TREND_H - 2 * TREND_PAD);
  // Runs of answers in weeks one after another; a week between them not answered breaks the line.
  const runs: (typeof points)[] = [];
  for (const p of points) {
    const run = runs.at(-1);
    const prev = run?.at(-1);
    if (run && prev && at(p.weekStart) - at(prev.weekStart) === 1) run.push(p);
    else runs.push([p]);
  }
  const avg = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const fact =
    s.latest === null
      ? ''
      : (s.latest === 1 || s.latest === 5
          ? t('coach.checkin.latestWord', {
              n: s.latest,
              word: s.latest === 1 ? series.lowLabel : series.highLabel,
            })
          : t('coach.checkin.latest', { n: s.latest })) +
        (s.average !== null && series.weeks.filter((w) => w.scale !== null).length > 1
          ? ` ${t('coach.checkin.average', {
              avg: avg.format(s.average),
              count: series.weeks.filter((w) => w.scale !== null).length,
            })}`
          : '');
  return (
    <div className="checkin-trend">
      <p>{fact}</p>
      {points.length > 1 && (
        <div className="checkin-chart">
          <svg
            className="checkin-svg"
            viewBox={`0 0 ${String(TREND_W)} ${String(TREND_H)}`}
            role="img"
            aria-label={t('coach.checkin.trendLabel', {
              list: points
                .map((p) => t('coach.checkin.trendPoint', { week: week(p.weekStart), n: p.scale }))
                .join(', '),
            })}
          >
            <line className="mood-grid" x1={0} x2={TREND_W} y1={y(3)} y2={y(3)} />
            {runs.map((r) =>
              r.length > 1 ? (
                <polyline
                  key={r[0]?.weekStart}
                  className="mood-line"
                  points={r.map((p) => `${String(x(p.weekStart))},${String(y(p.scale))}`).join(' ')}
                />
              ) : null,
            )}
            {points.map((p) => (
              <circle key={p.weekStart} className="mood-point" cx={x(p.weekStart)} cy={y(p.scale)} r={2.5} />
            ))}
          </svg>
          <p className="mood-ticks" aria-hidden="true">
            <span>{week(first)}</span>
            <span>{week(last)}</span>
          </p>
        </div>
      )}
    </div>
  );
}

/** Short answers, latest first, each under the week it was about. */
function TextAnswers({ series }: { series: CheckinSeries }) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const week = dayFormat(locale, { day: 'numeric', month: 'short' });
  return (
    <ul className="checkin-answers">
      {[...series.weeks].reverse().map((w) => (
        <li key={w.weekStart}>
          <p className="brief-meta">
            {t('coach.checkin.week', { week: week(w.weekStart) })}
            {w.asked !== null && ` · ${t('coach.checkin.askedAs', { prompt: w.asked })}`}
          </p>
          <p className="client-note-body">{w.answer}</p>
        </li>
      ))}
    </ul>
  );
}

/** Adds a question or changes one, with suggestions in the client's language. */
function QuestionForm({
  clientId,
  locale,
  question,
  onDone,
}: {
  clientId: string;
  locale: 'en' | 'es';
  question: CheckinQuestion | null;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const save = useSaveQuestion(clientId);
  const [draft, setDraft] = useState<Draft>(
    question
      ? {
          kind: question.kind,
          prompt: question.prompt,
          lowLabel: question.lowLabel ?? '',
          highLabel: question.highLabel ?? '',
        }
      : EMPTY,
  );
  const promptId = useId();
  const lowId = useId();
  const highId = useId();
  const formId = useId();
  const promptInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    promptInput.current?.focus();
  }, []);
  const fields = questionToSave(draft);
  const edit = (next: Partial<Draft>) => {
    setDraft({ ...draft, ...next });
    save.reset();
  };
  const label = question ? t('coach.checkin.editTitle') : t('coach.checkin.addTitle');
  return (
    <form
      className="checkin-form"
      aria-labelledby={formId}
      onSubmit={(e) => {
        e.preventDefault();
        if (!fields) return;
        save.mutate({ id: question?.id ?? null, fields }, { onSuccess: onDone });
      }}
    >
      <h3 id={formId} className="field-label">
        {label}
      </h3>
      {!question && (
        <div className="checkin-suggest" role="group" aria-label={t('coach.checkin.suggestLabel')}>
          <span className="client-sub">{t('coach.checkin.suggestLabel')}</span>
          {SUGGESTIONS.map((s) => (
            <Button
              key={s.key}
              variant="quiet"
              onClick={() => {
                const words: { prompt: string; low?: string; high?: string } = SUGGESTED[locale][s.key];
                edit({
                  kind: s.kind,
                  prompt: words.prompt,
                  lowLabel: words.low ?? '',
                  highLabel: words.high ?? '',
                });
              }}
            >
              {t(`coach.checkin.suggest.${s.key}.name`)}
            </Button>
          ))}
        </div>
      )}
      <Segmented
        label={t('coach.checkin.kindLabel')}
        value={draft.kind}
        onChange={(kind) => {
          edit({ kind });
        }}
        options={[
          { value: 'scale', label: t('coach.checkin.kindScale') },
          { value: 'text', label: t('coach.checkin.kindText') },
        ]}
      />
      <label htmlFor={promptId} className="field-label">
        {t('coach.checkin.promptLabel', { language: t(`coach.checkin.language.${locale}`) })}
      </label>
      <input
        id={promptId}
        ref={promptInput}
        className="field-input"
        lang={locale}
        maxLength={PROMPT_MAX}
        value={draft.prompt}
        onChange={(e) => {
          edit({ prompt: e.target.value });
        }}
      />
      {draft.kind === 'scale' && (
        <div className="checkin-ends-fields">
          <div className="field">
            <label htmlFor={lowId} className="field-label">
              {t('coach.checkin.lowLabel')}
            </label>
            <input
              id={lowId}
              className="field-input"
              lang={locale}
              maxLength={LABEL_MAX}
              value={draft.lowLabel}
              onChange={(e) => {
                edit({ lowLabel: e.target.value });
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={highId} className="field-label">
              {t('coach.checkin.highLabel')}
            </label>
            <input
              id={highId}
              className="field-input"
              lang={locale}
              maxLength={LABEL_MAX}
              value={draft.highLabel}
              onChange={(e) => {
                edit({ highLabel: e.target.value });
              }}
            />
          </div>
        </div>
      )}
      {question && <p className="field-hint">{t('coach.checkin.editHint')}</p>}
      <div className="client-notes-actions">
        <Button type="submit" variant="secondary" loading={save.isPending} disabled={!fields}>
          {t('coach.checkin.save')}
        </Button>
        <Button variant="quiet" disabled={save.isPending} onClick={onDone}>
          {t('coach.checkin.cancel')}
        </Button>
        {save.isError && (
          <span role="alert" className="client-points-alert">
            {isFull(save.error)
              ? t('coach.checkin.full', { count: MAX_QUESTIONS })
              : t('coach.checkin.saveFailed')}
          </span>
        )}
      </div>
    </form>
  );
}
