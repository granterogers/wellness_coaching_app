import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { localUserId } from '@/adapters/auth';
import { formatLocale } from '@/i18n';
import { Link } from 'react-router';
import { MOODS, type Mood } from '@/shared/practice';
import {
  answered,
  answersView,
  answersToSend,
  sameAnswers,
  type AnswerDraft,
  type AnswerWrite,
} from '@/shared/checkin';
import { supplementWeek, type SupplementCell } from '@/shared/supplements';
import { localDateIn, type LocalDate } from '@/shared/time';
import {
  percentOf,
  reflectionOpen,
  reflectionView,
  weekView,
  welcomeBack,
  type WeekCell,
} from '@/shared/week';
import { Button } from '@/ui/Button';
import { MoodGlyph, UiGlyph } from '@/ui/Glyph';
import { OrbitWeek } from '@/ui/Orbit';
import { orbitLabel } from './orbitLabel';
import { Snackbar } from '@/ui/Snackbar';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { save, useWaitingWrites } from './today/data';
import { useNow } from './useNow';
import { useOffline, waitingForConnection } from './useOffline';
import { useWeek, type WeekData } from './week/data';
import { CheckinFields } from './week/Checkin';
import { QuietBoundary } from '@/ui/QuietBoundary';
import { clientKey, queryClient } from '@/app/queryClient';
import type { PointsData } from './points/data';
import { REFUSED_COPY, useLoggingClosed, useRefused, type Closed } from './refused';

const WeekStreak = lazy(() => import('./points/screens').then((m) => ({ default: m.WeekStreak })));

/** Whether a streak line may show: not when the saved points say coaching hasn't begun or it's off. */
function streakExpected(): boolean {
  const saved = queryClient.getQueryData<PointsData | null>(clientKey('points'));
  return saved === undefined || (saved !== null && saved.settings.streak !== 'none');
}

/** The writes Week makes, whose refusals it explains. */
const WEEK_WRITES = ['reflection'] as const;
/** How long a refusal's message stays (as Today's undo offer). */
const NOTICE_MS = 5000;

interface Kept {
  userId: string;
  week: LocalDate;
  mood: number | null;
  text: string | null;
  answers?: AnswerWrite[] | undefined;
}
/**
 * The last reflection the server refused on this page load, so what the client wrote isn't lost
 * when the form goes (they can still read and copy it).
 */
let keptReflection: Kept | null = null;

/** A date in the client's language, read as a calendar date (not shifted by the device's zone). */
const at = (day: LocalDate) => new Date(`${day}T12:00:00Z`);

export function Week() {
  const { t } = useTranslation();
  const query = useWeek();
  const offline = useOffline();
  const [now] = useNow();
  // A reflection being written keeps its week on screen, past midnight and through any reload
  // (focus, a sync), until it's saved or its edits are undone.
  const [writing, setWriting] = useState<WeekData | null>(null);
  // After midnight in the client's zone, load the new day (a new week on Monday).
  const stale = query.data !== undefined && localDateIn(now, query.data.timeZone) !== query.data.today;
  const { refetch } = query;
  useEffect(() => {
    if (stale && !writing) void refetch();
  }, [stale, writing, refetch]);

  const data = writing && query.data && writing.weekStart !== query.data.weekStart ? writing : query.data;
  if (data) return <WeekLoaded data={data} onWriting={setWriting} />;
  return (
    <main className="client-page week">
      <h1 className="font-display text-title">{t('week.title')}</h1>
      {query.isError ? (
        <ErrorState
          title={t('ui.errorTitle')}
          body={t('ui.errorBody')}
          retryLabel={t('ui.retry')}
          onRetry={() => void query.refetch()}
        />
      ) : waitingForConnection(query, offline) ? (
        // Never loaded on this device, and offline: the read waits for the connection. Say so.
        <EmptyState title={t('ui.offlineTitle')} body={t('week.offlineBody')} />
      ) : (
        <Skeleton lines={3} label={t('week.loading')} />
      )}
    </main>
  );
}

function WeekLoaded({ data, onWriting }: { data: WeekData; onWriting: (writing: WeekData | null) => void }) {
  const { t, i18n } = useTranslation();
  const queue = useWaitingWrites();
  const view = weekView(data.items, queue, data.today, i18n.language, data.restDays);
  const supplements = supplementWeek(data.supplements ?? [], queue, view.days, data.today, i18n.language);
  const lang = formatLocale(i18n.language);
  const short = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const weekday = new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' });
  const narrow = new Intl.DateTimeFormat(lang, { weekday: 'narrow', timeZone: 'UTC' });
  const first = view.days[0] as LocalDate;
  const last = view.days[6] as LocalDate;
  const ring = view.rings[view.todayIndex];
  const back = welcomeBack({
    // A tick still waiting on this device may be the practice that closes the gap.
    missedDays: view.queued ? 0 : data.missedDays,
    dueToday: (ring?.practices.length ?? 0) > 0,
    restToday: ring?.rest ?? false,
    practisedToday: ring?.practices.some((p) => p.done) ?? false,
  });
  const seven = data.lastSeven;
  const month = percentOf(data.month?.practised_days ?? null, data.month?.scheduled_days ?? null);
  // A reflection the server refused has left the queue: say why. While logging is closed (consent
  // withdrawn, or a refusal said so) the form isn't offered at all.
  const closed = useLoggingClosed();
  const [notice, setNotice] = useState<string | null>(null);
  const [holdNotice, setHoldNotice] = useState(false);
  const userId = localUserId();
  const [kept, setKept] = useState(() =>
    keptReflection?.userId === userId && keptReflection.week === data.weekStart ? keptReflection : null,
  );
  const heading = useRef<HTMLHeadingElement>(null);
  const slot = useRef<HTMLDivElement | null>(null);
  /** Focus left the form for nowhere (its button disabled itself while saving). */
  const focusDropped = useRef(false);
  const watchSlot = useCallback((el: HTMLDivElement | null) => {
    slot.current = el;
    if (!el) return;
    const within = () => {
      focusDropped.current = false;
    };
    const left = (e: FocusEvent) => {
      focusDropped.current = e.relatedTarget === null;
    };
    el.addEventListener('focusin', within);
    el.addEventListener('focusout', left);
    return () => {
      el.removeEventListener('focusin', within);
      el.removeEventListener('focusout', left);
    };
  }, []);
  useRefused(WEEK_WRITES, ({ write, reason }) => {
    setNotice(t(REFUSED_COPY[reason]));
    if (reason !== 'logging-closed' || write.kind !== 'reflection' || !userId) return;
    if (write.day === data.weekStart) {
      keptReflection = {
        userId,
        week: write.day,
        mood: write.mood,
        text: write.text,
        answers: write.answers,
      };
      setKept(keptReflection);
    }
    // The form is going: focus in it (or just dropped from it) would be lost, so it moves to the
    // heading. Only when the form was showing (not the closed note's link to Me).
    const active = document.activeElement;
    const dropped = focusDropped.current;
    focusDropped.current = false;
    if (closed || !reflectionOpen(data.today)) return;
    if (slot.current?.contains(active) || ((!active || active === document.body) && dropped))
      requestAnimationFrame(() => {
        heading.current?.focus();
      });
  });
  useEffect(() => {
    if (!notice || holdNotice) return;
    // Clears only the notice it was set for, as a newer one may be set while this timer fires.
    const timer = setTimeout(() => {
      setNotice((current) => (current === notice ? null : current));
    }, NOTICE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [notice, holdNotice]);

  return (
    <main className="client-page week">
      <header className="today-header">
        <p className="today-day">
          <span aria-hidden="true">
            {t('week.range', { from: short.format(at(first)), to: short.format(at(last)) }).toUpperCase()}
          </span>
          <span className="sr-only">
            {t('week.rangeLong', { from: short.format(at(first)), to: short.format(at(last)) })}
          </span>
        </p>
        <h1 ref={heading} tabIndex={-1} className="font-display text-title">
          {t('week.title')}
        </h1>
      </header>

      {back && (
        <p className="week-back">
          {t('week.welcomeBack')} <Link to="/today">{t('week.toToday')}</Link>
        </p>
      )}

      <OrbitWeek
        days={view.rings.map((r) => ({ practices: r.practices, rest: r.rest }))}
        todayIndex={view.todayIndex}
        label={orbitLabel(t, 'week', view.done, view.partial, view.due)}
      />

      {/* Room kept for the streak line unless this device already knows there's none to show. */}
      {streakExpected() && (
        <div className="week-streak-slot">
          <QuietBoundary>
            <Suspense fallback={null}>
              <WeekStreak />
            </Suspense>
          </QuietBoundary>
        </div>
      )}

      {(seven?.scheduled_days || month !== null) && (
        <ul className="week-words">
          {seven?.scheduled_days ? (
            <li>
              {t('week.lastSeven', { practised: seven.practised_days ?? 0, count: seven.scheduled_days })}
            </li>
          ) : null}
          {month !== null && <li>{t('week.month', { percent: month })}</li>}
        </ul>
      )}

      {view.rows.length === 0 ? (
        <EmptyState title={t('week.empty')} />
      ) : (
        <div className="week-grid-wrap">
          <table className="week-grid">
            <caption className="sr-only">{t('week.gridCaption')}</caption>
            <thead>
              <tr>
                <td />
                {view.days.map((day, d) => (
                  <th key={day} scope="col" data-today={d === view.todayIndex || undefined}>
                    <span aria-hidden="true">{narrow.format(at(day))}</span>
                    <span className="sr-only">{weekday.format(at(day))}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr key={row.practiceId}>
                  <th scope="row">{row.title}</th>
                  {row.cells.map((cell, d) => (
                    <td key={view.days[d]} data-today={d === view.todayIndex || undefined}>
                      <Mark cell={cell} label={cell === 'none' ? '' : t(`week.cell.${cell}`)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {supplements.length > 0 && (
        <section className="week-supplements" aria-labelledby="week-supplements-title">
          <h2 id="week-supplements-title" className="supplements-title">
            <UiGlyph name="capsule" />
            {t('supplements.title')}
          </h2>
          <div className="week-grid-wrap">
            <table className="week-grid">
              <caption className="sr-only">{t('supplements.weekCaption')}</caption>
              <thead>
                <tr>
                  <td />
                  {view.days.map((day, d) => (
                    <th key={day} scope="col" data-today={d === view.todayIndex || undefined}>
                      <span aria-hidden="true">{narrow.format(at(day))}</span>
                      <span className="sr-only">{weekday.format(at(day))}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {supplements.map((row) => (
                  <tr key={row.practiceId}>
                    <th scope="row">
                      {row.title}
                      {row.due > 0 && (
                        <span className="week-supplement-count">
                          <span aria-hidden="true">
                            {t('supplements.weekCount', { taken: row.taken, due: row.due })}
                          </span>
                          <span className="sr-only">
                            {t('supplements.weekCountLong', { taken: row.taken, due: row.due })}
                          </span>
                        </span>
                      )}
                    </th>
                    {row.cells.map((cell, d) => (
                      <td key={view.days[d]} data-today={d === view.todayIndex || undefined}>
                        <SupplementMark
                          cell={cell}
                          label={cell === 'none' ? '' : t(`supplements.cell.${cell}`)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {view.queued && <p className="today-queued">{t('ui.queued')}</p>}

      {reflectionOpen(data.today) && (
        <div ref={watchSlot}>
          {closed ? (
            <ClosedReflection
              closed={closed}
              shown={kept ?? data.reflection}
              answers={keptAnswers(data, kept)}
            />
          ) : (
            <ReflectionForm data={data} onWriting={onWriting} />
          )}
        </div>
      )}

      <Snackbar message={notice} onHold={setHoldNotice} />
    </main>
  );
}

/**
 * In place of the form while logging is closed: what the client wrote this week, if anything
 * (refused here, or saved before), to read and copy, and one quiet line on why there's no form.
 */
function ClosedReflection({
  closed,
  shown,
  answers,
}: {
  closed: Exclude<Closed, null>;
  shown: { mood: number | null; text: string | null } | null;
  /** The week's check-in answers (refused here, or saved before), each with its question. */
  answers: KeptAnswer[];
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const line = (
    <p className="field-hint week-closed">
      {closed === 'consent' ? (
        <Trans i18nKey="week.reflectPaused" components={{ me: <Link to="/me" /> }} />
      ) : (
        t('week.reflectClosed')
      )}
    </p>
  );
  if ((!shown || (shown.mood === null && !shown.text)) && answers.length === 0) return line;
  return (
    <section className="week-reflection" aria-labelledby={titleId}>
      <h2 id={titleId} className="font-display text-prompt">
        {t('week.reflectTitle')}
      </h2>
      {shown && shown.mood !== null && (
        <p className="field-hint">
          {t('week.reflectMood')}: {t(`mood.${shown.mood}`)}
        </p>
      )}
      {shown?.text && <p className="week-kept">{shown.text}</p>}
      {answers.map((a) => (
        <div key={a.id} className="week-kept-answer">
          <p className="field-hint">{a.prompt}</p>
          <p className="week-kept">
            {a.scale === null
              ? a.text
              : a.word
                ? t('week.checkin.scaleAnswerWord', { n: a.scale, word: a.word })
                : t('week.checkin.scaleAnswer', { n: a.scale })}
          </p>
        </div>
      ))}
      {line}
    </section>
  );
}

/**
 * The week's check-in answers to show while the form isn't offered: those a refused save carried
 * (`kept`), else those saved before; each with its question's words.
 */
interface KeptAnswer {
  /** The question's id (a refused save's) or the answer's (one saved). */
  id: number;
  prompt: string;
  scale: number | null;
  /** The end word, for a 1 or a 5. */
  word: string | null;
  text: string | null;
}
const endWord = (scale: number | null, low: string | null, high: string | null) =>
  scale === 1 ? low : scale === 5 ? high : null;
function keptAnswers(data: WeekData, kept: Kept | null): KeptAnswer[] {
  const questions = data.questions ?? [];
  const lines: KeptAnswer[] = kept?.answers
    ? kept.answers.flatMap((a) => {
        const q = questions.find((x) => x.id === a.question);
        return q
          ? [
              {
                id: q.id,
                prompt: q.prompt,
                scale: a.scale,
                word: endWord(a.scale, q.lowLabel, q.highLabel),
                text: a.text,
              },
            ]
          : [];
      })
    : (data.answers ?? [])
        .filter((a) => a.weekStart === data.weekStart)
        .map((a) => ({
          id: a.id,
          prompt: a.prompt,
          scale: a.scale,
          word: endWord(a.scale, a.lowLabel, a.highLabel),
          text: a.answer,
        }));
  return lines.filter((l) => l.scale !== null || l.text);
}

/** A supplement's day: the practice marks' shapes (taken fills, as done does), squared. */
function SupplementMark({ cell, label }: { cell: SupplementCell; label: string }) {
  if (cell === 'none') return null;
  return (
    <span className="week-mark" data-cell={cell === 'taken' ? 'done' : cell}>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** A day's mark for one practice: a lit point, a half-lit one, an open ring, or a rest dash. */
function Mark({ cell, label }: { cell: WeekCell; label: string }) {
  if (cell === 'none') return null;
  return (
    <span className="week-mark" data-cell={cell}>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function ReflectionForm({
  data,
  onWriting,
}: {
  data: WeekData;
  onWriting: (writing: WeekData | null) => void;
}) {
  const { t } = useTranslation();
  const queue = useWaitingWrites();
  const shown = reflectionView(data.reflection, queue, data.weekStart);
  // The coach's check-in questions (DECISIONS 2026-12-30), answered with the reflection. None: the
  // form is as it always was.
  const questions = data.questions ?? [];
  const shownAnswers = answersView(questions, data.answers ?? [], queue, data.weekStart);
  // Until the client edits, the form follows what's saved (a newer copy from the server, or the
  // queue once it has loaded); their edits, and what they saved here, are a draft on top.
  const [edits, setDraft] = useState<{
    mood: Mood | null;
    text: string;
    answers: Record<number, AnswerDraft>;
  } | null>(null);
  // What was last saved here: "Saved" only once the server holds exactly that.
  const [submitted, setSubmitted] = useState<{
    mood: Mood | null;
    text: string | null;
    answers: Record<number, AnswerDraft>;
  } | null>(null);
  const server = data.reflection;
  const landed =
    submitted !== null &&
    (server?.mood ?? null) === submitted.mood &&
    (server?.text ?? null) === submitted.text &&
    sameAnswers(questions, answersView(questions, data.answers ?? [], [], data.weekStart), submitted.answers);
  // Once what was saved here has landed, the form follows the server again (a newer copy from
  // another device included).
  const draft =
    landed &&
    edits?.mood === submitted.mood &&
    (edits.text.trim() || null) === submitted.text &&
    sameAnswers(questions, edits.answers, submitted.answers)
      ? null
      : edits;
  const mood = draft ? draft.mood : ((shown.mood as Mood | null) ?? null);
  const text = draft ? draft.text : (shown.text ?? '');
  const answers = draft ? draft.answers : shownAnswers;
  const titleId = useId();
  const textId = useId();
  const trimmed = text.trim();
  const reflectionChanged = mood !== shown.mood || (trimmed || null) !== shown.text;
  const changed = reflectionChanged || !sameAnswers(questions, answers, shownAnswers);
  const something = mood !== null || trimmed !== '' || questions.some((q) => answered(q, answers[q.id]));
  const answersSaved = Object.keys(shownAnswers).length > 0;
  // Nothing left to save is a save only where answers were saved: taking them back clears them
  // (and a reflection emptied with them). Without, the form is as it always was.
  const canSave = changed && (something || answersSaved);
  const edit = (next: { mood: Mood | null; text: string; answers: Record<number, AnswerDraft> }) => {
    setDraft(next);
    setSubmitted(null);
  };
  // Writing means unsaved edits: undoing them, or saving, lets the screen move on.
  const writing = draft !== null && changed;
  useEffect(() => {
    onWriting(writing ? data : null);
  }, [writing, data, onWriting]);
  useEffect(
    () => () => {
      onWriting(null);
    },
    [onWriting],
  );
  const status =
    submitted === null ? '' : shown.queued ? t('ui.queued') : landed ? t('week.reflectSaved') : '';
  const saved = shown.saved || answersSaved;

  return (
    <section className="week-reflection" aria-labelledby={titleId}>
      <h2 id={titleId} className="font-display text-prompt">
        {t('week.reflectTitle')}
      </h2>
      <p className="sheet-body">{t('week.reflectBody')}</p>
      <form
        className="sheet-note"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSave) return;
          const next = { mood, text: trimmed || null, answers };
          save({
            kind: 'reflection',
            id: crypto.randomUUID(),
            day: data.weekStart,
            mood: next.mood,
            text: next.text,
            // Only with questions: without, the write is as it always was. Only the answers that
            // changed (given, changed or taken back), so nothing stored is rewritten; with the mood
            // and words as they were, the reflection is left alone (another device's included).
            ...(questions.length
              ? {
                  answers: answersToSend(questions, answers, shownAnswers),
                  ...(reflectionChanged ? {} : { answersOnly: true as const }),
                }
              : {}),
          });
          setSubmitted(next);
          // Keep showing what was saved while the queue takes it (no flash of the older copy).
          setDraft({ mood, text: trimmed, answers });
        }}
      >
        <fieldset className="moods">
          <legend className="sr-only">{t('week.reflectMood')}</legend>
          {MOODS.map((m) => (
            <button
              key={m}
              type="button"
              className="mood"
              aria-pressed={mood === m}
              onClick={() => {
                edit({ mood: mood === m ? null : m, text, answers });
              }}
            >
              <MoodGlyph mood={m} />
              <span>{t(`mood.${m}`)}</span>
            </button>
          ))}
        </fieldset>
        <label htmlFor={textId} className="field-label">
          {t('week.reflectLabel')}
        </label>
        <textarea
          id={textId}
          className="field-input"
          rows={4}
          maxLength={2000}
          value={text}
          onChange={(e) => {
            edit({ mood, text: e.target.value, answers });
          }}
        />
        <CheckinFields
          questions={questions}
          answers={answers}
          onChange={(question, next) => {
            edit({ mood, text, answers: { ...answers, [question]: next } });
          }}
        />
        <Button type="submit" variant="secondary" disabled={!canSave}>
          {saved ? t('week.reflectUpdate') : t('week.reflectSave')}
        </Button>
        <p className="field-hint" role="status">
          {status}
        </p>
      </form>
    </section>
  );
}
