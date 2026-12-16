import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import type { FlagKind } from '@/shared/flags';
import { useRoster, useRosterLive } from './data';
import { SPARK_DAYS, sparkTotals, type RosterEntry, type SparkDay } from './roster';
import { CompletionSpark, MoodSpark } from './Spark';

/**
 * The coach's roster (brief §7, §10): every client, those needing attention first, with their
 * programme day, the last 14 days' practice and feeling, last activity and voice notes to hear.
 * Live: the database pulses the coach's channel and the roster refetches.
 */
export function RosterPanel() {
  const { t } = useTranslation();
  const roster = useRoster();
  useRosterLive();

  return (
    <section className="roster" aria-labelledby="roster-title">
      <h2 id="roster-title" className="coach-panel-title">
        {t('coach.roster.title')}
      </h2>
      {roster.isPending ? (
        <Skeleton lines={3} label={t('coach.roster.loading')} />
      ) : roster.isError ? (
        <ErrorState
          title={t('coach.roster.errorTitle')}
          body={t('coach.roster.errorBody')}
          retryLabel={t('coach.retry')}
          onRetry={() => void roster.refetch()}
        />
      ) : roster.data.current.length + roster.data.past.length === 0 ? (
        <EmptyState title={t('coach.roster.emptyTitle')} body={t('coach.roster.emptyBody')} />
      ) : (
        <>
          <RosterTable entries={roster.data.current} caption={t('coach.roster.caption')} />
          {roster.data.past.length > 0 && (
            <>
              <h3 className="roster-subtitle">{t('coach.roster.past')}</h3>
              <RosterTable entries={roster.data.past} caption={t('coach.roster.pastCaption')} />
            </>
          )}
        </>
      )}
    </section>
  );
}

function RosterTable({ entries, caption }: { entries: readonly RosterEntry[]; caption: string }) {
  const { t } = useTranslation();
  if (entries.length === 0) return null;
  return (
    // Scrolls sideways on narrow screens, so it can take focus and be scrolled by keyboard.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="roster-scroll" role="region" aria-label={caption} tabIndex={0}>
      <table className="roster-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{t('coach.roster.colClient')}</th>
            <th scope="col">{t('coach.roster.colProgramme')}</th>
            <th scope="col">{t('coach.roster.colDone', { days: SPARK_DAYS })}</th>
            <th scope="col">{t('coach.roster.colFeeling')}</th>
            <th scope="col">{t('coach.roster.colLastActive')}</th>
            <th scope="col" className="roster-num">
              {t('coach.roster.colVoice')}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <Row key={e.id} entry={e} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({ entry: e }: { entry: RosterEntry }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const status = e.summary.status;
  const coached = status === 'active' || status === 'paused' || status === 'ended';
  const totals = sparkTotals(e.spark);
  const dayName = (d: SparkDay) =>
    new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(`${d.day}T00:00:00Z`));
  const doneTitle = (d: SparkDay) =>
    `${dayName(d)}: ${d.rest ? t('coach.roster.dayRest') : t('coach.roster.dayDone', { done: d.done, due: d.due })}`;
  const moodTitle = (d: SparkDay) =>
    `${dayName(d)}: ${t('coach.roster.dayMood', { mood: formatMood(d.mood ?? 0, locale) })}`;

  return (
    <tr>
      <th scope="row" className="roster-client">
        <span className="roster-name">{e.name ?? t('coach.roster.unnamed')}</span>
        {status !== 'active' && <span className="roster-status">{t(`coach.roster.status.${status}`)}</span>}
        {e.flags.length > 0 && <FlagList flags={e.flags} />}
      </th>
      <td className="roster-mono">
        {e.programme ? (
          <span aria-label={t('coach.roster.programmeDayLabel', e.programme)}>
            {t('coach.roster.programmeDay', e.programme)}
          </span>
        ) : (
          <span className="roster-none">{t('coach.roster.none')}</span>
        )}
      </td>
      {!coached ? (
        <td colSpan={2} className="roster-none">
          {t('coach.roster.notStarted')}
        </td>
      ) : !e.summary.seesLogs ? (
        <td colSpan={2} className="roster-none">
          {t('coach.roster.notShared')}
        </td>
      ) : (
        <>
          <td>
            <CompletionSpark
              days={e.spark}
              dayTitle={doneTitle}
              label={
                totals.due === 0
                  ? t('coach.roster.sparkNothingDue', { days: SPARK_DAYS })
                  : t('coach.roster.sparkDone', { done: totals.done, due: totals.due, days: SPARK_DAYS })
              }
            />
          </td>
          <td>
            <MoodSpark
              days={e.spark}
              dayTitle={moodTitle}
              label={
                totals.mood === null
                  ? t('coach.roster.sparkNoMood', { days: SPARK_DAYS })
                  : t('coach.roster.sparkMood', { mood: formatMood(totals.mood, locale), days: SPARK_DAYS })
              }
            />
          </td>
        </>
      )}
      <td>{lastActive(e, locale, t) ?? <Dash />}</td>
      <td className="roster-mono roster-num">
        {e.summary.seesLogs ? e.summary.unheardVoiceNotes : <Dash />}
      </td>
    </tr>
  );
}

function FlagList({ flags }: { flags: readonly FlagKind[] }) {
  const { t } = useTranslation();
  return (
    <ul className="roster-flags" aria-label={t('coach.roster.flagsLabel')}>
      {flags.map((f) => (
        <li key={f} className="roster-flag">
          {t(`coach.roster.flag.${f}`)}
        </li>
      ))}
    </ul>
  );
}

const formatMood = (mood: number, locale: string) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(mood);

/** A cell with nothing to show: a quiet dash, read out as "none". */
function Dash() {
  const { t } = useTranslation();
  return (
    <>
      <span aria-hidden="true" className="roster-none">
        –
      </span>
      <span className="sr-only">{t('coach.roster.none')}</span>
    </>
  );
}

function lastActive(e: RosterEntry, locale: string, t: (key: string) => string): string | null {
  if (!e.summary.seesLogs || e.summary.status === 'invited') return null;
  if (e.idleDays === null) return t('coach.roster.never');
  const text = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-e.idleDays, 'day');
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}
