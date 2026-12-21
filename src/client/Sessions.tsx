import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import { countdown, pastSessions, sessionIcs, upcomingSessions, type Session } from '@/shared/sessions';
import { localDateIn } from '@/shared/time';
import { Button } from '@/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { useSessions, type SessionsData } from './sessions/data';
import { useNow } from './useNow';

/** Past sessions shown before "Show earlier". */
export const PAST_SHOWN = 5;

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function Sessions() {
  const { t } = useTranslation();
  const query = useSessions();
  if (query.data) return <SessionsLoaded data={query.data} />;
  return (
    <main className="client-page">
      <h1 className="font-display text-title">{t('sessions.title')}</h1>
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

/** Dates and times in the client's own zone, in their language. */
function useWhen(timeZone: string, now: Date) {
  const { t, i18n } = useTranslation();
  const lang = formatLocale(i18n.language);
  const thisYear = localDateIn(now, timeZone).slice(0, 4);
  const day = (withYear: boolean) =>
    new Intl.DateTimeFormat(lang, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      ...(withYear ? { year: 'numeric' } : {}),
      timeZone,
    });
  const time = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit', timeZone });
  return {
    day: (s: Session) =>
      day(localDateIn(new Date(s.startsAt), timeZone).slice(0, 4) !== thisYear).format(new Date(s.startsAt)),
    times: (s: Session) =>
      t('sessions.timeRange', {
        from: time.format(new Date(s.startsAt)),
        to: time.format(new Date(s.endsAt)),
      }),
  };
}

function SessionsLoaded({ data }: { data: SessionsData }) {
  const { t } = useTranslation();
  const [now] = useNow();
  const upcoming = upcomingSessions(data.sessions, now);
  const next = upcoming.find((s) => s.status === 'scheduled');
  const later = upcoming.filter((s) => s !== next);
  const past = pastSessions(data.sessions, now);
  const device = deviceZone();

  return (
    <main className="client-page sessions">
      <h1 className="font-display text-title">{t('sessions.title')}</h1>
      {data.sessions.length === 0 ? (
        <EmptyState title={t('sessions.empty')} />
      ) : (
        <>
          {next ? (
            <NextSession session={next} now={now} timeZone={data.timeZone} />
          ) : (
            <p className="sessions-none">{t('sessions.noneBooked')}</p>
          )}
          {later.length > 0 && (
            <SessionList
              id="sessions-later"
              title={t('sessions.later')}
              sessions={later}
              data={data}
              now={now}
            />
          )}
          {past.length > 0 && <PastList sessions={past} data={data} now={now} />}
        </>
      )}
      {device && device !== data.timeZone && (
        <p className="sessions-zone">{t('sessions.zoneHint', { zone: data.timeZone })}</p>
      )}
    </main>
  );
}

function NextSession({ session, now, timeZone }: { session: Session; now: Date; timeZone: string }) {
  const { t, i18n } = useTranslation();
  const when = useWhen(timeZone, now);
  const left = countdown(session.startsAt, session.endsAt, now, timeZone);
  const relative = new Intl.RelativeTimeFormat(formatLocale(i18n.language), { numeric: 'auto' });
  const soon =
    left.kind === 'days'
      ? relative.format(left.n, 'day')
      : left.kind === 'hours'
        ? relative.format(left.n, 'hour')
        : left.kind === 'minutes'
          ? relative.format(left.n, 'minute')
          : null;
  const ics = sessionIcs(session, t('sessions.calendarTitle'), now);
  const date = localDateIn(new Date(session.startsAt), timeZone);

  return (
    <section className="sessions-next" aria-labelledby="sessions-next-title">
      <h2 id="sessions-next-title" className="sessions-heading">
        {t('sessions.next')}
      </h2>
      <p className="sessions-next-day font-display text-title">
        <time dateTime={session.startsAt}>{when.day(session)}</time>
      </p>
      <p className="sessions-next-time">{when.times(session)}</p>
      <p className="sessions-next-countdown">
        {soon === null ? t('sessions.underWay') : t('sessions.startsIn', { when: soon })}
      </p>
      <div className="sessions-next-actions">
        {session.meetingUrl?.startsWith('https://') && (
          <a className="btn btn-primary" href={session.meetingUrl} target="_blank" rel="noopener noreferrer">
            {t('sessions.join')}
          </a>
        )}
        <a
          className="btn btn-secondary"
          href={`data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`}
          download={`session-${date}.ics`}
        >
          {t('sessions.addToCalendar')}
        </a>
      </div>
    </section>
  );
}

function SessionList({
  ref,
  id,
  title,
  sessions,
  data,
  now,
  children,
}: {
  id: string;
  title: string;
  sessions: Session[];
  data: SessionsData;
  now: Date;
  children?: React.ReactNode;
  ref?: React.Ref<HTMLElement>;
}) {
  const { t } = useTranslation();
  const when = useWhen(data.timeZone, now);
  return (
    <section ref={ref} className="sessions-list" aria-labelledby={id}>
      <h2 id={id} className="sessions-heading">
        {title}
      </h2>
      <ul>
        {sessions.map((s) => (
          <li key={s.id} className="sessions-item" tabIndex={-1}>
            <time dateTime={s.startsAt} className="sessions-item-day">
              {when.day(s)}
            </time>
            <span className="sessions-item-time">{when.times(s)}</span>
            {(s.status === 'cancelled' || s.status === 'completed') && (
              <span className="sessions-item-status">{t(`sessions.status.${s.status}`)}</span>
            )}
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}

function PastList({ sessions, data, now }: { sessions: Session[]; data: SessionsData; now: Date }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLElement>(null);
  const shown = all ? sessions : sessions.slice(0, PAST_SHOWN);
  // The button goes once pressed: focus moves to the first session it brought in.
  useEffect(() => {
    if (!all) return;
    const first: HTMLElement | undefined =
      list.current?.querySelectorAll<HTMLElement>('.sessions-item')[PAST_SHOWN];
    first?.focus();
  }, [all]);
  return (
    <SessionList
      ref={list}
      id="sessions-past"
      title={t('sessions.past')}
      sessions={shown}
      data={data}
      now={now}
    >
      {!all && sessions.length > PAST_SHOWN && (
        <Button
          variant="quiet"
          className="sessions-more"
          onClick={() => {
            setAll(true);
          }}
        >
          {t('sessions.showEarlier', { count: sessions.length - PAST_SHOWN })}
        </Button>
      )}
    </SessionList>
  );
}
