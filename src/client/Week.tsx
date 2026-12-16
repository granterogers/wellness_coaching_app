import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { MOODS, type Mood } from '@/shared/practice';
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
import { MoodGlyph } from '@/ui/Glyph';
import { OrbitWeek } from '@/ui/Orbit';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { save, useWaitingWrites } from './today/data';
import { useNow } from './useNow';
import { useWeek, type WeekData } from './week/data';

/** A date in the client's language, read as a calendar date (not shifted by the device's zone). */
const at = (day: LocalDate) => new Date(`${day}T12:00:00Z`);

export function Week() {
  const { t } = useTranslation();
  const query = useWeek();
  const [now] = useNow();
  // After midnight in the client's zone, load the new day (a new week on Monday).
  const stale = query.data !== undefined && localDateIn(now, query.data.timeZone) !== query.data.today;
  const { refetch } = query;
  useEffect(() => {
    if (stale) void refetch();
  }, [stale, refetch]);

  if (query.data) return <WeekLoaded data={query.data} />;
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
      ) : (
        <Skeleton lines={3} label={t('ui.loading')} />
      )}
    </main>
  );
}

function WeekLoaded({ data }: { data: WeekData }) {
  const { t, i18n } = useTranslation();
  const queue = useWaitingWrites();
  const view = weekView(data.items, queue, data.today, i18n.language, data.restDays);
  const lang = i18n.language;
  const short = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const weekday = new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' });
  const narrow = new Intl.DateTimeFormat(lang, { weekday: 'narrow', timeZone: 'UTC' });
  const first = view.days[0] as LocalDate;
  const last = view.days[6] as LocalDate;
  const practisedToday = view.rings[view.todayIndex]?.practices.some((p) => p.done) ?? false;
  const back = welcomeBack(data.lastPractised, data.today, practisedToday);
  const seven = data.lastSeven;
  const month = percentOf(data.month?.practised_days ?? null, data.month?.scheduled_days ?? null);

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
        <h1 className="font-display text-title">{t('week.title')}</h1>
      </header>

      {back && (
        <p className="week-back">
          {t('week.welcomeBack')} <Link to="/today">{t('week.toToday')}</Link>
        </p>
      )}

      <OrbitWeek
        days={view.rings.map((r) => ({ practices: r.practices, rest: r.rest }))}
        todayIndex={view.todayIndex}
        label={t('ui.orbitWeek', { done: view.done, count: view.due })}
      />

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
                    <abbr title={weekday.format(at(day))} aria-label={weekday.format(at(day))}>
                      {narrow.format(at(day))}
                    </abbr>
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

      {view.queued && <p className="today-queued">{t('ui.queued')}</p>}

      {reflectionOpen(data.today) && <ReflectionForm data={data} />}
    </main>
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

function ReflectionForm({ data }: { data: WeekData }) {
  const { t } = useTranslation();
  const queue = useWaitingWrites();
  const shown = reflectionView(data.reflection, queue, data.weekStart);
  const [mood, setMood] = useState<Mood | null>((shown.mood as Mood | null) ?? null);
  const [text, setText] = useState(shown.text ?? '');
  const [savedNow, setSavedNow] = useState(false);
  const titleId = useId();
  const textId = useId();
  const trimmed = text.trim();
  const changed = mood !== shown.mood || (trimmed || null) !== shown.text;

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
          if (mood === null && !trimmed) return;
          save({
            kind: 'reflection',
            id: crypto.randomUUID(),
            day: data.weekStart,
            mood,
            text: trimmed || null,
          });
          setSavedNow(true);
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
                setMood(mood === m ? null : m);
                setSavedNow(false);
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
            setText(e.target.value);
            setSavedNow(false);
          }}
        />
        <Button type="submit" variant="secondary" disabled={(mood === null && !trimmed) || !changed}>
          {shown.saved ? t('week.reflectUpdate') : t('week.reflectSave')}
        </Button>
        <p className="field-hint" role="status">
          {savedNow ? (shown.queued ? t('ui.queued') : t('week.reflectSaved')) : ''}
        </p>
      </form>
    </section>
  );
}
