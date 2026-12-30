import type { ReactNode } from 'react';
import { sessionDay } from '../dates';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import { Link } from 'react-router';
import { useOverflows } from '../useOverflows';
import { Avatar } from '@/ui/Avatar';
import { EmptyState, ErrorState, OfflineBadge, Skeleton } from '@/ui/States';
import type { FlagKind } from '@/shared/flags';
import {
  ACTIVITY_WINDOW_DAYS,
  SPARK_DAYS,
  sparkTotals,
  type RosterEntry,
  type SparkDay,
} from '@/shared/roster';
import { nextSessions } from '@/shared/sessions';
import { useMinute } from '../useMinute';
import { useNextSessions, useRoster } from './data';
import { CompletionSpark, MoodSpark } from './Spark';

/**
 * The coach's roster (brief §7, §10): every client, those needing attention first, with their
 * programme day, the last 14 days' practice and feeling, last activity and voice notes to hear.
 * Live: the coach area's shell keeps the channel (useRosterLive), and the roster refetches.
 */
/** `labelledBy`: the id of the heading that names the roster (the page's own title). */
export function RosterPanel({ labelledBy }: { labelledBy: string }) {
  const { t } = useTranslation();
  const roster = useRoster();
  const offline = roster.fetchStatus === 'paused';

  let body: ReactNode;
  if (roster.isPending)
    body = offline ? (
      <EmptyState title={t('coach.roster.offlineTitle')} body={t('coach.roster.offlineBody')} />
    ) : (
      <Skeleton lines={3} label={t('coach.roster.loading')} />
    );
  else if (roster.isError)
    body = (
      <ErrorState
        title={t('coach.roster.errorTitle')}
        body={t('coach.roster.errorBody')}
        retryLabel={t('coach.retry')}
        onRetry={() => void roster.refetch()}
      />
    );
  else if (roster.data.current.length + roster.data.members.length + roster.data.past.length === 0)
    body = <EmptyState title={t('coach.roster.emptyTitle')} body={t('coach.roster.emptyBody')} />;
  else
    body = (
      <>
        {offline && <OfflineBadge label={t('coach.roster.offlineTitle')} />}
        <RosterTable entries={roster.data.current} caption={t('coach.roster.caption')} />
        {roster.data.members.length > 0 && (
          <>
            <h2 id="roster-members" className="roster-subtitle">
              {t('coach.roster.members')}
            </h2>
            <RosterTable entries={roster.data.members} caption={t('coach.roster.membersCaption')} />
          </>
        )}
        {roster.data.past.length > 0 && (
          <>
            <h2 id="roster-past" className="roster-subtitle">
              {t('coach.roster.past')}
            </h2>
            <RosterTable entries={roster.data.past} caption={t('coach.roster.pastCaption')} />
          </>
        )}
      </>
    );

  return (
    <section className="roster" aria-labelledby={labelledBy}>
      {body}
    </section>
  );
}

/** Whether the element's content is wider than the element itself (it scrolls sideways). */
function RosterTable({ entries, caption }: { entries: readonly RosterEntry[]; caption: string }) {
  const { t } = useTranslation();
  const [ref, overflows] = useOverflows();
  const sessions = useNextSessions();
  const now = useMinute();
  const next = nextSessions(sessions.data ?? [], now);
  // While loading, the column says nothing; a failed load says so, never "nothing booked".
  const nextCell = (id: string) => {
    const at = next.get(id);
    if (at !== undefined) return <NextSession at={at} now={now} />;
    if (sessions.isError) return <span className="roster-none">{t('coach.roster.nextFailed')}</span>;
    return sessions.isPending ? null : <Dash />;
  };
  if (entries.length === 0) return null;
  // Only when it scrolls sideways does the table's frame take focus (to be scrolled by keyboard),
  // and then it is a named region; otherwise the table's own caption names it once.
  const scroller = overflows ? { role: 'region', 'aria-label': caption, tabIndex: 0 } : {};
  return (
    <div ref={ref} className="roster-scroll" data-overflows={overflows || undefined} {...scroller}>
      <table className="roster-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{t('coach.roster.colClient')}</th>
            <th scope="col">{t('coach.roster.flagsLabel')}</th>
            <th scope="col">{t('coach.roster.colProgramme')}</th>
            <th scope="col">{t('coach.roster.colDone', { days: SPARK_DAYS })}</th>
            <th scope="col">{t('coach.roster.colFeeling')}</th>
            <th scope="col">{t('coach.roster.colLastActive')}</th>
            <th scope="col">{t('coach.roster.colNext')}</th>
            <th scope="col" className="roster-num">
              {t('coach.roster.colVoice')}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <Row key={e.id} entry={e} next={nextCell(e.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({ entry: e, next }: { entry: RosterEntry; next: ReactNode }) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const status = e.summary.status;
  const coached = status === 'active' || status === 'paused' || status === 'ended';
  // The status shows unless it is the usual one, or a flag already says it.
  // A member's table already says what they are (a paused member is still a member).
  const showStatus =
    e.summary.member !== true && status !== 'active' && !(status === 'invited' && e.flags.includes('invite'));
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
      {/* Only the name heads the row: a screen reader repeats the row header before every cell. */}
      <th scope="row" className="roster-client">
        <Link to={`/coach/clients/${e.id}`} className="roster-name">
          <Avatar name={e.name} photoPath={e.photoPath} size="roster" locale={i18n.language} lazy />
          <span className="roster-name-text">{e.name ?? t('coach.roster.unnamed')}</span>
        </Link>
      </th>
      <td>
        {showStatus && <span className="roster-status">{t(`coach.roster.status.${status}`)}</span>}
        {e.flags.length > 0 ? (
          <FlagList flags={e.flags} unread={e.summary.unreadMessages} />
        ) : (
          !showStatus && <Dash />
        )}
      </td>
      <td>
        <Programme entry={e} />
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
                  : t('coach.roster.sparkDone', { done: totals.done, count: totals.due, days: SPARK_DAYS })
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
      <td>
        <LastActive entry={e} />
      </td>
      <td>{next}</td>
      <td className="roster-num">
        {e.summary.seesLogs ? (
          <span className={e.summary.unheardVoiceNotes === 0 ? 'roster-data roster-none' : 'roster-data'}>
            {e.summary.unheardVoiceNotes}
          </span>
        ) : (
          <Dash />
        )}
      </td>
    </tr>
  );
}

export function Programme({ entry: e }: { entry: RosterEntry }) {
  const { t } = useTranslation();
  const p = e.programme;
  if (p === null) return <Dash />;
  if (p.phase === 'upcoming')
    return <span className="roster-none">{t('coach.roster.programmeUpcoming', { count: p.startsIn })}</span>;
  if (p.phase === 'finished')
    return <span className="roster-none">{t('coach.roster.programmeFinished')}</span>;
  // The short form is for the eye; a screen reader hears it in words.
  return (
    <>
      <span aria-hidden="true" className="roster-data">
        {t('coach.roster.programmeDay', p)}
      </span>
      <span className="sr-only">{t('coach.roster.programmeDayLabel', p)}</span>
    </>
  );
}

export function LastActive({ entry: e }: { entry: RosterEntry }) {
  const { t, i18n } = useTranslation();
  const a = e.lastActive;
  if (a === null) return <Dash />;
  if (a.kind === 'never') return <>{t('coach.roster.never')}</>;
  if (a.kind === 'beyond') return <>{t('coach.roster.beyond', { days: ACTIVITY_WINDOW_DAYS })}</>;
  const locale = formatLocale(i18n.language);
  const text = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-a.days, 'day');
  return <>{text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)}</>;
}

/**
 * When the next session starts, in the coach's own time, as the client's page writes it:
 * "Fri 18 Dec 10:00" ("Sun 3 Jan 2027 16:00" when it isn't this year). One under way says so.
 */
export function NextSession({ at, now }: { at: string; now: Date }) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const when = new Date(at);
  const thisYear = when.getFullYear() === now.getFullYear();
  const day = sessionDay(locale, when, !thisYear);
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(when);
  return (
    <time dateTime={at} className="roster-next">
      <span>{day}</span> <span>{time}</span>
      {/* Free to wrap onto its own line in a narrow column. */}
      {when.getTime() <= now.getTime() && ` ${t('coach.roster.nextUnderWay')}`}
    </time>
  );
}

export function FlagList({ flags, unread }: { flags: readonly FlagKind[]; unread?: number | undefined }) {
  const { t } = useTranslation();
  return (
    <ul className="roster-flags">
      {flags.map((f) => (
        <li key={f} className="roster-flag">
          {f === 'message'
            ? t('coach.roster.flag.message', { count: Math.max(1, unread ?? 1) })
            : t(`coach.roster.flag.${f}`)}
        </li>
      ))}
    </ul>
  );
}

export const formatMood = (mood: number, locale: string) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(mood);

/** A cell with nothing to show: a quiet dash, read out in words. */
export function Dash() {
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
