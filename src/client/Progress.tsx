import './progress/i18n';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import type { Mood } from '@/shared/practice';
import {
  beganWithin,
  featuredMonth,
  feelingsInWords,
  monthDays,
  monthOf,
  monthSummaries,
  pastMonths,
  previousMonth,
  twelveWeeks,
  weeklyFeelings,
  weeksTotals,
  type FeelingEntry,
  type Month,
  type MonthSummary,
  type WeekOrbit,
} from '@/shared/progressView';
import { bestToShow } from '@/shared/points';
import { isoWeekStart, type LocalDate } from '@/shared/time';
import { Button } from '@/ui/Button';
import { MoodGlyph } from '@/ui/Glyph';
import { OrbitWeeks } from '@/ui/OrbitWeeks';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { streakWords } from './points/Points';
import { useLiveProgress, type LiveProgress } from './points/screens';
import { usePoints } from './points/data';
import { FeelingLine } from './progress/FeelingLine';
import { useProgressHistory, type PastReflection } from './progress/data';
import { useOffline, waitingForConnection } from './useOffline';

/** Past reflections and past months shown before "Show earlier…". */
export const REFLECTIONS_SHOWN = 4;
export const MONTHS_SHOWN = 3;

/** A date in the client's language, read as a calendar date (not shifted by the device's zone). */
const at = (day: LocalDate) => new Date(`${day}T12:00:00Z`);

/**
 * The client's Progress tab (DECISIONS 2026-12-30): the month just ended (from the 1st to the 7th),
 * level, points and streak, twelve weeks in the orbit's language, their feelings over time, their
 * past reflections and past months. Calm by rule: nothing missed is ever counted or coloured.
 */
export function Progress() {
  const { t } = useTranslation();
  const points = usePoints();
  const live = useLiveProgress();
  const offline = useOffline();
  if (live) return <ProgressLoaded live={live} />;
  return (
    <main className="client-page progress">
      <h1 className="font-display text-title">{t('progress.title')}</h1>
      {points.data === null ? (
        <EmptyState title={t('progress.notStarted')} />
      ) : points.isError ? (
        <ErrorState
          title={t('ui.errorTitle')}
          body={t('progress.errorBody')}
          retryLabel={t('ui.retry')}
          onRetry={() => void points.refetch()}
        />
      ) : waitingForConnection(points, offline) ? (
        // Never loaded on this device, and offline: the read waits for the connection. Say so.
        <EmptyState title={t('ui.offlineTitle')} body={t('progress.offlineBody')} />
      ) : (
        <Skeleton lines={4} label={t('progress.loading')} />
      )}
    </main>
  );
}

/**
 * The points' history is enough for the level, the weeks and the months; feelings and reflections
 * (their own read, saved for offline use too) fill in when they arrive, each section saying calmly
 * if they can't.
 */
function ProgressLoaded({ live }: { live: LiveProgress }) {
  const { t, i18n } = useTranslation();
  const history = useProgressHistory();
  const offline = useOffline();
  const { data, today, days, progress } = live;
  const lang = formatLocale(i18n.language);
  const featured = featuredMonth(data.startedOn, today);
  const months = pastMonths(data.startedOn, today).filter((m) => m !== featured);
  const feelings = history.data?.feelings;
  // Past months only: today's own row never changes them, so the server's history (a stable
  // reference between refetches) is enough, and the work runs again only when it, the feelings or
  // the month changes, never on the minute's re-render.
  const month = monthOf(today);
  const summaries = useMemo(() => {
    const all = pastMonths(data.startedOn, monthDays(month).from);
    const list = monthSummaries(all, {
      days: data.days,
      reflectionWeeks: data.reflectionWeeks,
      feelings: feelings ?? [],
      startedOn: data.startedOn,
      settings: data.settings,
    });
    return new Map(list.map((s) => [s.month, s]));
  }, [data.days, data.reflectionWeeks, data.startedOn, data.settings, feelings, month]);
  const summaryOf = (m: Month) => summaries.get(m) as MonthSummary;
  const thisWeek = isoWeekStart(today);
  return (
    <main className="client-page progress">
      <h1 className="font-display text-title">{t('progress.title')}</h1>
      {featured && <FeaturedMonth summary={summaryOf(featured)} lang={lang} />}
      <Weeks
        weeks={twelveWeeks(days, data.startedOn, today)}
        since={beganWithin(data.startedOn, today)}
        lang={lang}
      />
      {/* While the month just ended leads, its card has the level and streak: never said twice. */}
      {!featured && <Facts progress={progress} lang={lang} />}
      {history.data ? (
        <>
          <Feelings feelings={history.data.feelings} today={today} lang={lang} />
          <Reflections
            reflections={history.data.reflections.filter((r) => r.weekStart < thisWeek)}
            lang={lang}
          />
        </>
      ) : history.isError ? (
        // In the place of the section it holds back, at the screen's own sizes.
        <Section title={t('progress.feelings.title')} className="progress-feelings">
          <p className="progress-line">{t('progress.historyError')}</p>
          <Button variant="secondary" className="progress-retry" onClick={() => void history.refetch()}>
            {t('ui.retry')}
          </Button>
        </Section>
      ) : waitingForConnection(history, offline) ? (
        <Section title={t('progress.feelings.title')} className="progress-feelings">
          <p className="progress-line">{t('progress.historyOffline')}</p>
        </Section>
      ) : (
        <Skeleton lines={3} label={t('progress.loading')} />
      )}
      {months.length > 0 && <PastMonths months={months} summaryOf={summaryOf} lang={lang} />}
    </main>
  );
}

function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section className={`progress-section ${className ?? ''}`.trim()} aria-labelledby={id}>
      <h2 id={id} className="progress-section-title">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Facts({ progress, lang }: { progress: LiveProgress['progress']; lang: string }) {
  const { t } = useTranslation();
  const s = progress.streak;
  const now = s && s.current > 0 ? streakWords(progress, t) : null;
  const longest = bestToShow(s);
  const best =
    s && longest !== null
      ? t(s.mode === 'weekly' ? 'points.streak.weeks' : 'points.streak.days', { count: longest })
      : null;
  return (
    <Section title={t('progress.facts.title')}>
      <dl className="progress-facts">
        <div>
          <dt>{t('progress.facts.level')}</dt>
          <dd>{progress.level.level}</dd>
        </div>
        <div>
          <dt>{t('progress.facts.points')}</dt>
          <dd>{new Intl.NumberFormat(lang).format(progress.points)}</dd>
        </div>
        {now && (
          <div>
            <dt>{t('progress.facts.streak')}</dt>
            <dd>{now}</dd>
          </div>
        )}
        {best && (
          <div>
            <dt>{t('progress.facts.best')}</dt>
            <dd>{best}</dd>
          </div>
        )}
      </dl>
    </Section>
  );
}

/** The weeks as rings: twelve, or since the client began when that is nearer. */
function Weeks({ weeks, since, lang }: { weeks: WeekOrbit[]; since: boolean; lang: string }) {
  const { t } = useTranslation();
  const short = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const long = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const totals = weeksTotals(weeks);
  return (
    <Section
      title={t(since ? 'progress.weeks.sinceTitle' : 'progress.weeks.title')}
      className="progress-weeks"
    >
      <OrbitWeeks
        label={t(since ? 'progress.weeks.sinceList' : 'progress.weeks.list')}
        weeks={weeks.map((w) => ({
          key: w.start,
          days: w.days,
          current: w.current,
          caption: short.format(at(w.start)),
          label: weekLabel(w, long.format(at(w.start)), t),
        }))}
      />
      <p className="progress-line">
        {totals.practised > 0
          ? t(since ? 'progress.weeks.practisedSince' : 'progress.weeks.practised', {
              count: totals.practised,
            })
          : t('progress.weeks.none')}
        {totals.rested > 0 && <> {t('progress.weeks.rested', { count: totals.rested })}</>}
      </p>
    </Section>
  );
}

/** A week's name for screen readers: when, and what was practised (never what wasn't). */
function weekLabel(w: WeekOrbit, date: string, t: TFunction): string {
  const when = w.current ? t('progress.weeks.thisWeek') : t('progress.weeks.week', { date });
  if (w.days.every((d) => d === 'before')) return `${when}: ${t('progress.weeks.before')}`;
  const parts = [
    w.practised > 0 ? t('progress.weeks.days', { count: w.practised }) : t('progress.weeks.quiet'),
  ];
  if (w.rested > 0) parts.push(t('progress.weeks.rest', { count: w.rested }));
  return `${when}: ${parts.join(', ')}`;
}

function Feelings({ feelings, today, lang }: { feelings: FeelingEntry[]; today: LocalDate; lang: string }) {
  const { t } = useTranslation();
  const weeks = weeklyFeelings(feelings, today);
  const words = feelingsInWords(feelings, today);
  const short = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' });
  return (
    <Section title={t('progress.feelings.title')} className="progress-feelings">
      {words.mood === null ? (
        <p className="progress-line">{t('progress.feelings.none')}</p>
      ) : (
        <>
          <FeelingLine
            weeks={weeks}
            today={today}
            label={t('progress.feelings.chart')}
            moodName={(m: Mood) => t(`mood.${m}`)}
            weekName={(day) => t('progress.weeks.week', { date: short.format(at(day)) })}
          />
          <p className="progress-line">
            {t('progress.feelings.mostly', { mood: t(`mood.${words.mood}`) })}
            {words.trend && <> {t(`progress.feelings.${words.trend}`)}</>}
          </p>
        </>
      )}
    </Section>
  );
}

/** Shows `shown` items, then all of them; focus moves to the first one the button brought in. */
function useMore(shown: number) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!all) return;
    list.current?.querySelectorAll<HTMLElement>(':scope > li')[shown]?.focus();
  }, [all, shown]);
  return {
    all,
    list,
    showAll: () => {
      setAll(true);
    },
  };
}

function Reflections({ reflections, lang }: { reflections: PastReflection[]; lang: string }) {
  const { t } = useTranslation();
  const long = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const kept = reflections.filter((r) => r.mood !== null || (r.text ?? '').trim() !== '');
  const { all, list, showAll } = useMore(REFLECTIONS_SHOWN);
  const shown = all ? kept : kept.slice(0, REFLECTIONS_SHOWN);
  return (
    <Section title={t('progress.reflections.title')} className="progress-reflections">
      {kept.length === 0 ? (
        <p className="progress-line">{t('progress.reflections.none')}</p>
      ) : (
        <>
          <ol ref={list} className="progress-list">
            {shown.map((r) => (
              <li key={r.weekStart} tabIndex={-1} className="progress-reflection">
                <p className="progress-when">
                  {t('progress.reflections.week', { date: long.format(at(r.weekStart)) })}
                </p>
                {r.mood !== null && r.mood >= 1 && r.mood <= 5 && (
                  <p className="progress-mood">
                    <MoodGlyph mood={r.mood as Mood} />
                    {t(`mood.${r.mood}`)}
                  </p>
                )}
                {r.text && <p className="progress-text">{r.text}</p>}
              </li>
            ))}
          </ol>
          {!all && kept.length > REFLECTIONS_SHOWN && (
            <Button variant="quiet" className="progress-more" onClick={showAll}>
              {t('progress.reflections.more')}
            </Button>
          )}
        </>
      )}
    </Section>
  );
}

const capital = (name: string, lang: string) => name.charAt(0).toLocaleUpperCase(lang) + name.slice(1);

const monthName = (month: Month, lang: string, year = false) => {
  const name = new Intl.DateTimeFormat(lang, {
    month: 'long',
    ...(year ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(at(monthDays(month).from));
  return year ? capital(name, lang) : name;
};

/** A month in a few facts and a line on how it felt. Nothing about what wasn't done. */
function MonthBody({ summary, lang }: { summary: MonthSummary; lang: string }) {
  const { t } = useTranslation();
  const quiet = summary.daysPractised === 0 && summary.restDays === 0;
  const streak = summary.streak
    ? t(summary.streak.mode === 'weekly' ? 'points.streak.weeks' : 'points.streak.days', {
        count: summary.streak.length,
      })
    : null;
  const before = monthName(previousMonth(summary.month), lang);
  return (
    <>
      {quiet && <p className="progress-line">{t('progress.month.quiet')}</p>}
      <dl className="progress-facts">
        {!quiet && (
          <>
            <div>
              <dt>{t('progress.month.days')}</dt>
              <dd>{summary.daysPractised}</dd>
            </div>
            <div>
              <dt>{t('progress.month.practices')}</dt>
              <dd>{summary.practices}</dd>
            </div>
          </>
        )}
        {summary.restDays > 0 && (
          <div>
            <dt>{t('progress.month.rest')}</dt>
            <dd>{summary.restDays}</dd>
          </div>
        )}
        <div>
          <dt>{t('progress.month.level')}</dt>
          <dd>{summary.level}</dd>
        </div>
        {streak && (
          <div>
            <dt>{t('progress.month.streak')}</dt>
            <dd>{streak}</dd>
          </div>
        )}
      </dl>
      {summary.mood !== null && (
        <p className="progress-line">
          {t('progress.month.mood', { mood: t(`mood.${summary.mood}`) })}
          {summary.trend && <> {t(`progress.month.${summary.trend}`, { month: before })}</>}
        </p>
      )}
    </>
  );
}

/** The month just ended, at the top of the tab from the 1st to the 7th. */
function FeaturedMonth({ summary, lang }: { summary: MonthSummary; lang: string }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section className="progress-month" aria-labelledby={id}>
      <svg className="milestone-mark" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="8" />
        <circle className="milestone-halo" cx="12" cy="4" r="3.5" />
        <circle className="milestone-point" cx="12" cy="4" r="2" />
      </svg>
      <h2 id={id} className="progress-section-title">
        {t('progress.month.title', { month: monthName(summary.month, lang) })}
      </h2>
      {summary.daysPractised > 0 && (
        <p className="progress-line">
          {t('progress.month.done', { month: capital(monthName(summary.month, lang), lang) })}
        </p>
      )}
      <MonthBody summary={summary} lang={lang} />
    </section>
  );
}

function PastMonths({
  months,
  summaryOf,
  lang,
}: {
  months: Month[];
  summaryOf: (month: Month) => MonthSummary;
  lang: string;
}) {
  const { t } = useTranslation();
  const { all, list, showAll } = useMore(MONTHS_SHOWN);
  const shown = all ? months : months.slice(0, MONTHS_SHOWN);
  return (
    <Section title={t('progress.months.title')} className="progress-months">
      <ol ref={list} className="progress-list">
        {shown.map((month) => (
          <li key={month} tabIndex={-1} className="progress-past-month">
            <h3 className="progress-when">{monthName(month, lang, true)}</h3>
            <MonthBody summary={summaryOf(month)} lang={lang} />
          </li>
        ))}
      </ol>
      {!all && months.length > MONTHS_SHOWN && (
        <Button variant="quiet" className="progress-more" onClick={showAll}>
          {t('progress.months.more')}
        </Button>
      )}
    </Section>
  );
}
