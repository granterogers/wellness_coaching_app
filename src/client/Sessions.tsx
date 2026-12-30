import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import {
  countdown,
  originalSessionId,
  pastSessions,
  sessionIcs,
  upcomingSessions,
  type Session,
} from '@/shared/sessions';
import { localDateIn } from '@/shared/time';
import { sameZone } from '@/shared/zones';
import { Link } from 'react-router';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { useSessions, type SessionsData } from './sessions/data';
import { useUnreadMessages } from './coaching/data';
import { useNow } from './useNow';
import { useOffline, waitingForConnection } from './useOffline';

/** Past sessions shown before "Show earlier". */
export const PAST_SHOWN = 5;

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function Sessions() {
  const { t } = useTranslation();
  const query = useSessions();
  const offline = useOffline();
  if (query.data) return <SessionsLoaded data={query.data} />;
  return (
    <main className="client-page">
      <h1 className="font-display text-title">{t('sessions.title')}</h1>
      <MessagesLink />
      {query.isError ? (
        <ErrorState
          title={t('ui.errorTitle')}
          body={t('ui.errorBody')}
          retryLabel={t('ui.retry')}
          onRetry={() => void query.refetch()}
        />
      ) : waitingForConnection(query, offline) ? (
        // Never loaded on this device, and offline: the read waits for the connection. Say so.
        <EmptyState title={t('ui.offlineTitle')} body={t('sessions.offlineBody')} />
      ) : (
        <Skeleton lines={3} label={t('sessions.loading')} />
      )}
    </main>
  );
}

/** Dates and times in the client's own zone, in their language. */
function useWhen(timeZone: string, now: Date) {
  const { t, i18n } = useTranslation();
  const lang = formatLocale(i18n.language);
  const thisYear = localDateIn(now, timeZone).slice(0, 4);
  const formats = useMemo(
    () => ({
      day: new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long', timeZone }),
      time: new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit', timeZone }),
    }),
    [lang, timeZone],
  );
  const capital = (text: string) => text.charAt(0).toLocaleUpperCase(lang) + text.slice(1);
  return {
    // A standalone line, so it starts with a capital (Spanish weekdays are lower case mid-sentence).
    day: (s: Session) => {
      const day = formats.day.format(new Date(s.startsAt));
      const year = localDateIn(new Date(s.startsAt), timeZone).slice(0, 4);
      return capital(year === thisYear ? day : t('sessions.dayWithYear', { day, year }));
    },
    times: (s: Session) =>
      t('sessions.timeRange', {
        from: formats.time.format(new Date(s.startsAt)),
        to: formats.time.format(new Date(s.endsAt)),
      }),
  };
}

/** The zone's name for people with its city ("Eastern Time (New York)"), else the city alone. */
function zoneName(timeZone: string, lang: string): string {
  const city = (timeZone.split('/').pop() ?? timeZone).replaceAll('_', ' ');
  try {
    const named = new Intl.DateTimeFormat(lang, { timeZone, timeZoneName: 'longGeneric' })
      .formatToParts(new Date())
      .find((p) => p.type === 'timeZoneName')?.value;
    if (named && !/^GMT|^UTC/.test(named)) return named.includes(city) ? named : `${named} (${city})`;
  } catch {
    // An engine without longGeneric: the city below.
  }
  return city;
}

function SessionsLoaded({ data }: { data: SessionsData }) {
  const { t, i18n } = useTranslation();
  const [now] = useNow();
  const upcoming = upcomingSessions(data.sessions, now);
  const next = upcoming.find((s) => s.status === 'scheduled');
  const later = upcoming.filter((s) => s !== next);
  const past = pastSessions(data.sessions, now);
  const device = deviceZone();
  // Said beside the times it explains: in the next session's card, else under the title.
  const zoneHint =
    device && !sameZone(device, data.timeZone) ? (
      <p className="sessions-zone">
        {t('sessions.zoneHint', {
          zone: zoneName(data.timeZone, formatLocale(i18n.language)),
          me: t('tabs.me'),
        })}
      </p>
    ) : null;

  return (
    <main className="client-page sessions">
      <h1 className="font-display text-title">{t('sessions.title')}</h1>
      <MessagesLink />
      {!next && zoneHint}
      {next ? (
        <NextSession
          session={next}
          uidOf={originalSessionId(data.sessions, next.id)}
          now={now}
          timeZone={data.timeZone}
          zoneHint={zoneHint}
        />
      ) : data.sessions.length === 0 ? (
        <EmptyState
          title={t('sessions.empty')}
          body={t(data.bookUrl ? 'sessions.emptyBodyBook' : 'sessions.emptyBody')}
          action={data.bookUrl && <BookSession url={data.bookUrl} first />}
        />
      ) : (
        // Lists follow, so a compact note keeps the screen to three type sizes (not EmptyState's prompt).
        <div className="sessions-none">
          <p className="sessions-heading">{t('sessions.noneBooked')}</p>
          <p className="sessions-zone">{t('sessions.noneBookedBody')}</p>
        </div>
      )}
      {data.bookUrl && !next && data.sessions.length > 0 && <BookSession url={data.bookUrl} first />}
      {later.length > 0 && (
        <SessionList id="sessions-later" title={t('sessions.later')} sessions={later} data={data} now={now} />
      )}
      {/* With a session booked, booking another is rarer: after what's to come, so the dates stay in order. */}
      {data.bookUrl && next && <BookSession url={data.bookUrl} first={false} />}
      {past.length > 0 && <PastList sessions={past} data={data} now={now} />}
    </main>
  );
}

/** The way to the client's messages with their coach (DECISIONS 2026-12-30), with what waits unread. */
function MessagesLink() {
  const { t } = useTranslation();
  const unread = useUnreadMessages();
  return (
    <Link to="/sessions/messages" className="sessions-messages">
      <span className="sessions-messages-text">
        <span className="sessions-heading">{t('sessions.messages')}</span>
        <span className="sessions-messages-hint">
          {unread > 0 ? t('sessions.messagesUnread', { count: unread }) : t('sessions.messagesHint')}
        </span>
      </span>
      {unread > 0 && <span className="sessions-messages-dot" aria-hidden="true" />}
      <UiGlyph name="chevron" />
    </Link>
  );
}

/**
 * Booking with the coach in Calendly, in a new tab (the client's details already filled in). The
 * main action only when nothing is booked; with a session booked, a quieter one.
 */
function BookSession({ url, first }: { url: string; first: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="sessions-book">
      <a
        className={`btn ${first ? 'btn-primary' : 'btn-secondary'}`}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t(first ? 'sessions.book' : 'sessions.bookAnother')}
        <span className="sr-only"> {t('sessions.opensNewTab')}</span>
      </a>
    </div>
  );
}

function NextSession({
  session,
  uidOf,
  now,
  timeZone,
  zoneHint,
}: {
  session: Session;
  /** The first session of its reschedule chain, whose id the calendar event keeps. */
  uidOf: string;
  now: Date;
  timeZone: string;
  zoneHint: React.ReactNode;
}) {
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
  const ics = sessionIcs({ ...session, id: uidOf }, t('sessions.calendarTitle'), now);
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
      <p className="sessions-next-countdown" data-under-way={soon === null || undefined}>
        {soon === null ? t('sessions.underWay') : t('sessions.startsIn', { when: soon })}
      </p>
      {zoneHint}
      {/* Moving a Calendly booking happens through Calendly's own email; a session added by hand has none. */}
      {session.source === 'calendly' && <p className="sessions-zone">{t('sessions.changeHint')}</p>}
      <div className="sessions-next-actions">
        {session.meetingUrl?.startsWith('https://') && (
          <a className="btn btn-primary" href={session.meetingUrl} target="_blank" rel="noopener noreferrer">
            {t('sessions.join')}
          </a>
        )}
        {soon !== null && (
          <a
            className="btn btn-secondary"
            href={`data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`}
            download={`session-${date}.ics`}
          >
            {t('sessions.addToCalendar')}
          </a>
        )}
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
          <li key={s.id} className="sessions-item" data-status={s.status} tabIndex={-1}>
            <time dateTime={s.startsAt} className="sessions-item-day">
              {when.day(s)}
            </time>
            <span className="sessions-item-time">
              {s.status === 'cancelled'
                ? t('sessions.withStatus', { first: when.times(s), second: t('sessions.status.cancelled') })
                : s.status === 'completed'
                  ? t('sessions.withStatus', { first: when.times(s), second: t('sessions.status.completed') })
                  : when.times(s)}
            </span>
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
