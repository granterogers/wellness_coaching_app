import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RestSection } from './RestSection';
import { CoachNotFound } from '../CoachNotFound';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import type { TFunction } from 'i18next';
import { Link, useParams } from 'react-router';
import { EmptyState, ErrorState, OfflineBadge, Skeleton } from '@/ui/States';
import { Avatar } from '@/ui/Avatar';
import { MoodGlyph } from '@/ui/Glyph';
import { PRACTICE_TINT, type Mood } from '@/shared/practice';
import {
  DETAIL_WEEKS,
  RATE_DAYS,
  feed,
  heatTotals,
  heatmap,
  moodAverageOf,
  moodSeries,
  practiceRates,
  programmeMarks,
  type FeedDay,
  type FeedEvent,
  type Heatmap,
  type MoodPoint,
  type PracticeRate,
  type ProgrammeMark,
  type VoiceNote,
} from '@/shared/clientDetail';
import { addDays, daysBetween, type LocalDate } from '@/shared/time';
import { FlagList, LastActive, Programme, formatMood } from '../roster/Roster';
import { useJumpTo } from '../jump';
import { useOverflows } from '../useOverflows';
import { ClientNotFound, useClientDetail, useMarkHeard, type ClientDetailData } from './data';
import { HealthSection } from './HealthSection';
import { ManageSection } from './ManageSection';
import { manageState } from './manage';
import { MessagesSection } from './MessagesSection';
import { startReply } from './messages';
import { NotesSection } from './NotesSection';
import { CheckinSection } from './CheckinSection';
import { PointsSection } from './PointsSection';
import { SessionsSection } from './SessionsSection';
import { VideoPlayer } from './VideoPlayer';
import { isVideo, videoKeptUntil } from './voice';
import { VoicePlayer } from './VoicePlayer';

/**
 * The parts of a client's page that have an address of their own, `/coach/clients/<id>/<part>`:
 * the page opens at that part (`useJumpTo`). docs/COACH_ADDRESSES.md lists them.
 */
export const CLIENT_PARTS = {
  practice: 'section[aria-labelledby="heat-title"]',
  feelings: 'section[aria-labelledby="mood-title"]',
  completion: 'section[aria-labelledby="rates-title"]',
  points: '.client-points',
  sent: '.client-feed',
  health: '.client-health',
  sessions: '.client-sessions',
  messages: '.client-messages',
  notes: '.client-notes',
  checkin: '.client-checkin',
  manage: '.client-manage',
} as const;
export type ClientPart = keyof typeof CLIENT_PARTS;
export const isClientPart = (part: string | undefined): part is ClientPart =>
  part !== undefined && Object.hasOwn(CLIENT_PARTS, part);

/**
 * One client, for the coach (brief §10): who they are and what needs attention, twelve weeks of
 * practice as a heatmap, their feelings as a line with programme changes marked, completion per
 * practice, and a feed of what they sent, where voice notes can be marked heard.
 */
export function ClientDetail() {
  const { clientId = '', part } = useParams();
  const { t, i18n } = useTranslation();
  // An unknown part is the not-found page: nothing about the client is asked for it.
  const known = part === undefined || isClientPart(part);
  const detail = useClientDetail(clientId, known);
  const heading = useRef<HTMLHeadingElement>(null);
  const name = detail.data?.entry.name;
  useEffect(() => {
    heading.current?.focus();
  }, [clientId, detail.isPending]);
  // After the heading: an address naming a part of the page opens there instead.
  useJumpTo(isClientPart(part) ? CLIENT_PARTS[part] : undefined, detail.isSuccess);
  if (part !== undefined && !isClientPart(part)) return <CoachNotFound />;

  let body;
  if (detail.isPending)
    body =
      detail.fetchStatus === 'paused' ? (
        <EmptyState title={t('coach.client.offlineTitle')} body={t('coach.client.offlineBody')} />
      ) : (
        <Skeleton lines={4} label={t('coach.client.loading')} />
      );
  else if (detail.isError)
    body =
      detail.error instanceof ClientNotFound ? (
        <EmptyState title={t('coach.client.notFoundTitle')} body={t('coach.client.notFoundBody')} />
      ) : (
        <ErrorState
          title={t('coach.client.errorTitle')}
          body={t('coach.client.errorBody')}
          retryLabel={t('coach.retry')}
          onRetry={() => void detail.refetch()}
        />
      );
  else
    body = (
      <>
        {detail.fetchStatus === 'paused' && <OfflineBadge label={t('coach.client.offlineTitle')} />}
        <Detail data={detail.data} clientId={clientId} />
      </>
    );

  return (
    <main className="coach-main client">
      <Link to="/coach" className="client-back">
        {t('coach.client.back')}
      </Link>
      <div className="client-head">
        {detail.isSuccess && (
          <Avatar name={name} photoPath={detail.data.entry.photoPath} size="detail" locale={i18n.language} />
        )}
        <h1 ref={heading} tabIndex={-1} className="font-display text-title">
          {name ?? (detail.isPending ? t('coach.client.loading') : t('coach.client.title'))}
        </h1>
      </div>
      {detail.isSuccess && (
        <p className="client-links">
          <Link to={`/coach/clients/${clientId}/brief`} className="client-brief-link">
            {t('coach.brief.open')}
          </Link>
          <Link to={`/coach/clients/${clientId}/programme`} className="client-brief-link">
            {t('coach.programme.open')}
          </Link>
        </p>
      )}
      {body}
    </main>
  );
}

function Detail({ data, clientId }: { data: ClientDetailData; clientId: string }) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const { entry, summary, window, ended } = data;
  const short = dayFormat(locale, { day: 'numeric', month: 'long' });
  const programme = data.programmes.find((p) => p.id === summary.programmeId);
  const status = summary.status;
  const state = manageState(status, summary.member === true);
  const points = (
    <PointsSection
      key={clientId}
      clientId={clientId}
      status={status}
      startedOn={summary.startedOn}
      today={window.to}
      seesLogs={summary.seesLogs}
    />
  );
  const notes = (
    <NotesSection key={clientId} clientId={clientId} status={status} programmeId={summary.programmeId} />
  );
  // Correspondence, not health data (DECISIONS 2026-12-30): shown whatever the client consents to.
  const messages = (
    <MessagesSection
      key={`messages-${clientId}`}
      clientId={clientId}
      status={status}
      name={entry.name ?? t('coach.programme.theClient')}
      timeZone={summary.timeZone}
    />
  );
  const canReply = status === 'invited' || status === 'active' || status === 'paused';
  const sessions = (
    <SessionsSection
      key={`sessions-${clientId}`}
      clientId={clientId}
      status={status}
      name={entry.name ?? t('coach.programme.theClient')}
      clientTimeZone={summary.timeZone}
    />
  );
  // The coach's weekly check-in questions and the answers (DECISIONS 2026-12-30).
  const checkin = (
    <CheckinSection
      key={`checkin-${clientId}`}
      clientId={clientId}
      status={status}
      seesLogs={summary.seesLogs}
      since={window.from}
      today={window.to}
    />
  );
  // Under the points and streak: the client's rest days, while coaching is open.
  const rest = (
    <RestSection
      key={`rest-${clientId}`}
      clientId={clientId}
      name={entry.name ?? t('coach.programme.theClient')}
      open={status === 'active' || status === 'paused'}
    />
  );
  // Last in the side column: changing the link is rarer than anything above it.
  const manage = (
    <ManageSection
      key={`manage-${clientId}`}
      clientId={clientId}
      name={entry.name ?? t('coach.programme.theClient')}
      status={state}
    />
  );
  return (
    <>
      <section className="client-facts" aria-label={t('coach.client.factsLabel')}>
        <dl className="client-dl">
          <div>
            <dt>{t('coach.client.status')}</dt>
            <dd>{t(`coach.roster.status.${state}`)}</dd>
          </div>
          <div>
            <dt>{t('coach.roster.colProgramme')}</dt>
            <dd>
              {programme && `${programme.title} · `}
              <Programme entry={entry} />
            </dd>
          </div>
          <div>
            <dt>{t('coach.roster.colLastActive')}</dt>
            <dd>
              <LastActive entry={entry} />
            </dd>
          </div>
        </dl>
        {entry.flags.length > 0 && (
          <div className="client-attention">
            <h2 className="client-label">{t('coach.roster.flagsLabel')}</h2>
            <FlagList flags={entry.flags} unread={entry.summary.unreadMessages} />
          </div>
        )}
      </section>

      {!summary.seesLogs ? (
        <>
          {/* The same two columns as with consent, so the notes are always in one place. */}
          <div className="client-grid">
            <div className="client-charts">
              <EmptyState
                title={t('coach.client.notSharedTitle')}
                body={
                  status === 'invited'
                    ? t('coach.client.notSharedInvite')
                    : t('coach.client.notSharedConsent')
                }
              />
              {points}
              {rest}
            </div>
            <div className="client-side">
              {messages}
              {sessions}
              {checkin}
              {notes}
              {manage}
            </div>
          </div>
        </>
      ) : (
        <>
          {ended && <p className="client-sub">{t('coach.client.endedNote', { day: short(window.to) })}</p>}
          <div className="client-grid">
            <div className="client-charts">
              <HeatmapSection
                map={heatmap(
                  data.items,
                  data.restDays.map((r) => r.day),
                  window.to,
                )}
                ended={ended}
              />
              <MoodSection
                points={moodSeries(data.feelings, window.from, window.to)}
                marks={programmeMarks(data.programmes, window.from, window.to)}
                from={window.from}
                to={window.to}
              />
              <RatesSection
                rates={practiceRates(
                  data.items,
                  data.restDays.map((r) => r.day),
                  window.to,
                  locale,
                  !ended,
                )}
              />
              {/* Under what they did, the points they see and the streak the coach sets for them. */}
              {points}
              {rest}
              <FeedSection
                days={feed(
                  {
                    feelings: data.feelings,
                    voiceNotes: data.voiceNotes,
                    reflections: data.reflections,
                    restDays: data.restDays,
                  },
                  summary.timeZone,
                )}
                timeZone={summary.timeZone}
                clientId={clientId}
                canReply={canReply}
              />
            </div>
            <div className="client-side">
              {/* Their health answers first, then sessions, check-in and the coach's own notes; what
                  they sent sits under their charts, so the two columns end near each other. */}
              <HealthSection
                key={clientId}
                clientId={clientId}
                updated={summary.healthUpdated}
                timeZone={summary.timeZone}
                showEarlier
              />
              {messages}
              {sessions}
              {checkin}
              {notes}
              {manage}
            </div>
          </div>
        </>
      )}
    </>
  );
}

export const dayFormat = (locale: string, opts: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' });
  return (day: LocalDate) => f.format(new Date(`${day}T00:00:00Z`));
};

function HeatmapSection({ map, ended }: { map: Heatmap; ended: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const long = dayFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const week = dayFormat(locale, { day: 'numeric', month: 'short' });
  const month = dayFormat(locale, { month: 'short' });
  const weekday = dayFormat(locale, { weekday: 'short' });
  const totals = heatTotals(map);
  const caption = t('coach.client.heatCaption', { weeks: DETAIL_WEEKS });
  // On a narrow screen the twelve weeks scroll sideways; only then does the frame take focus.
  const [ref, overflows] = useOverflows();
  const frame = useRef<HTMLDivElement | null>(null);
  const scroller = overflows ? { role: 'region', 'aria-label': caption, tabIndex: 0 } : {};
  // When the weeks scroll, the frame opens on the latest; earlier weeks are a scroll back.
  useLayoutEffect(() => {
    const el = frame.current;
    if (overflows && el) el.scrollLeft = el.scrollWidth;
  }, [overflows]);
  const cellText = (d: Heatmap[number][number]) => {
    switch (d.kind) {
      case 'future':
        return ended ? t('coach.client.heatAfter') : t('coach.client.heatFuture');
      case 'rest':
        return t('coach.client.heatRest');
      case 'free':
        return t('coach.client.heatFree');
      case 'due':
        return d.partial > 0
          ? t('coach.client.heatPartial', { done: d.done, partial: d.partial, count: d.due })
          : t('coach.client.heatDone', { done: d.done, count: d.due });
    }
  };
  return (
    <section className="client-section" aria-labelledby="heat-title">
      <h2 id="heat-title" className="client-label">
        {t('coach.client.heatTitle', { weeks: DETAIL_WEEKS })}
      </h2>
      <p className="client-sub">
        {totals.scheduled === 0
          ? t('coach.client.heatNothingDue')
          : t('coach.client.heatSummary', { practised: totals.practised, count: totals.scheduled })}
      </p>
      <div
        ref={(el) => {
          frame.current = el;
          ref(el);
        }}
        className="heat-scroll"
        {...scroller}
      >
        <table className="heat">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <td />
              {map.map((w, i) => {
                const first = w[0]?.day;
                if (!first) return <th key={i} scope="col" />;
                // The eye gets a month's name over its first Monday (and over the first column when
                // there's room before the next); a screen reader hears each week.
                const date = Number(first.slice(8));
                const newMonth = date <= 7 || (i === 0 && date <= 21);
                return (
                  <th key={first} scope="col" className="heat-week">
                    {newMonth && <span aria-hidden="true">{month(first)}</span>}
                    <span className="sr-only">{week(first)}</span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 7 }, (_, dow) => (
              <tr key={dow}>
                <th scope="row" className="heat-dow">
                  {map[0]?.[dow] ? weekday(map[0][dow].day) : ''}
                </th>
                {map.map((w) => {
                  const d = w[dow];
                  if (!d) return <td key={dow} />;
                  const text = `${long(d.day)}: ${cellText(d)}`;
                  return (
                    <td key={d.day} title={text}>
                      <span
                        className={`heat-cell heat-${d.kind}${d.kind === 'due' ? ` heat-l${String(d.level)}` : ''}`}
                      />
                      <span className="sr-only">{text}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="heat-key" aria-label={t('coach.client.heatKey')}>
        <li>
          <span className="heat-cell heat-due heat-l3" aria-hidden="true" />
          {t('coach.client.keyAll')}
        </li>
        <li>
          <span className="heat-cell heat-due heat-l2" aria-hidden="true" />
          {t('coach.client.keyMost')}
        </li>
        <li>
          <span className="heat-cell heat-due heat-l1" aria-hidden="true" />
          {t('coach.client.keySome')}
        </li>
        <li>
          <span className="heat-cell heat-due heat-l0" aria-hidden="true" />
          {t('coach.client.keyNone')}
        </li>
        <li>
          <span className="heat-cell heat-rest" aria-hidden="true" />
          {t('coach.client.heatRest')}
        </li>
      </ul>
    </section>
  );
}

// Feeling line geometry, in viewBox units; the drawing stretches to its box (--mood-chart-h tall).
const SLOT = 6;
const CHART_H = 96;
const PAD = 8;

function MoodSection({
  points,
  marks,
  from,
  to,
}: {
  points: MoodPoint[];
  marks: ProgrammeMark[];
  from: LocalDate;
  to: LocalDate;
}) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const short = dayFormat(locale, { day: 'numeric', month: 'short' });
  const days = daysBetween(from, to) + 1;
  const width = Math.max(days, DETAIL_WEEKS * 7) * SLOT;
  const x = (day: LocalDate) => daysBetween(from, day) * SLOT + SLOT / 2;
  const y = (mood: number) => PAD + ((5 - mood) / 4) * (CHART_H - PAD * 2);
  const all = moodAverageOf(points, from, to);
  const week = moodAverageOf(points, addDays(to, -6), to);
  // Runs of consecutive days with a feeling join into a line; a gap breaks it.
  const runs: MoodPoint[][] = [];
  for (const p of points) {
    const last = runs.at(-1);
    const prev = last?.at(-1);
    if (last && prev && daysBetween(prev.day, p.day) === 1) last.push(p);
    else runs.push([p]);
  }
  const label =
    all === null
      ? t('coach.client.moodNone', { weeks: DETAIL_WEEKS })
      : week === null
        ? t('coach.client.moodSummaryNoWeek', { mood: formatMood(all, locale), weeks: DETAIL_WEEKS })
        : t('coach.client.moodSummary', {
            mood: formatMood(all, locale),
            week: formatMood(week, locale),
            weeks: DETAIL_WEEKS,
          });
  return (
    <section className="client-section" aria-labelledby="mood-title">
      <h2 id="mood-title" className="client-label">
        {t('coach.client.moodTitle')}
      </h2>
      <p className="client-sub">{label}</p>
      <div className="mood-chart">
        <ol className="mood-axis" aria-hidden="true">
          {[5, 3, 1].map((m) => (
            <li key={m}>{t(`mood.${String(m)}`)}</li>
          ))}
        </ol>
        <svg
          className="mood-svg"
          viewBox={`0 0 ${String(width)} ${String(CHART_H)}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={label}
        >
          {[1, 3, 5].map((m) => (
            <line key={m} className="mood-grid" x1={0} x2={width} y1={y(m)} y2={y(m)} />
          ))}
          {marks.map((m) => (
            <line
              key={`${m.programmeId}|${m.kind}|${m.day}`}
              className={`mood-mark mood-mark-${m.kind}`}
              x1={x(m.day)}
              x2={x(m.day)}
              y1={0}
              y2={CHART_H}
            >
              <title>{markText(m, short, t)}</title>
            </line>
          ))}
          {runs.map((r) =>
            r.length > 1 ? (
              <polyline
                key={r[0]?.day}
                className="mood-line"
                points={r.map((p) => `${String(x(p.day))},${String(y(p.mood))}`).join(' ')}
              />
            ) : null,
          )}
          {/* Points are zero-length round-capped lines, so they stay round when the drawing stretches;
              each has a wider see-through target for its tooltip. */}
          {points.map((p) => (
            <rect
              key={`hit${p.day}`}
              className="mood-hit"
              x={x(p.day) - SLOT / 2}
              y={0}
              width={SLOT}
              height={CHART_H}
            >
              <title>{`${short(p.day)}: ${formatMood(p.mood, locale)}`}</title>
            </rect>
          ))}
          {points.map((p) => (
            <line
              key={p.day}
              className="mood-point"
              x1={x(p.day)}
              x2={x(p.day)}
              y1={y(p.mood)}
              y2={y(p.mood)}
            >
              <title>{`${short(p.day)}: ${formatMood(p.mood, locale)}`}</title>
            </line>
          ))}
        </svg>
        <p className="mood-ticks" aria-hidden="true">
          <span>{short(from)}</span>
          <span>{short(to)}</span>
        </p>
      </div>
      {marks.length > 0 && (
        <ul className="mood-marks" aria-label={t('coach.client.marksLabel')}>
          {marks.map((m) => (
            <li key={`${m.programmeId}|${m.kind}|${m.day}`} className={`mood-marks-${m.kind}`}>
              {markText(m, short, t)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function markText(m: ProgrammeMark, short: (d: LocalDate) => string, t: TFunction) {
  return `${short(m.day)} · ${t(`coach.client.mark.${m.kind}`, { title: m.title })}`;
}

function RatesSection({ rates }: { rates: PracticeRate[] }) {
  const { t } = useTranslation();
  return (
    <section className="client-section" aria-labelledby="rates-title">
      <h2 id="rates-title" className="client-label">
        {t('coach.client.ratesTitle', { days: RATE_DAYS })}
      </h2>
      {rates.length === 0 ? (
        <p className="client-sub">{t('coach.client.ratesNone', { days: RATE_DAYS })}</p>
      ) : (
        <ul className="rates">
          {rates.map((r) => (
            <li key={r.practiceId} className="rate">
              <span
                className="rate-tint"
                style={{ background: `var(--tint-${String(PRACTICE_TINT[r.type])})` }}
                aria-hidden="true"
              />
              <span className="rate-title">{r.title}</span>
              <span className="rate-figure">
                {t('coach.client.rate', { done: r.done + r.partial, count: r.due })}
                {r.percent !== null && <span className="roster-data"> {r.percent}%</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FeedSection({
  days,
  timeZone,
  clientId,
  canReply,
}: {
  days: FeedDay[];
  timeZone: string;
  clientId: string;
  /** Coaching is open: a recorded note or a reflection can be answered with a message. */
  canReply: boolean;
}) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const long = dayFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <section className="client-section client-feed" aria-labelledby="feed-title">
      <h2 id="feed-title" className="client-label">
        {t('coach.client.feedTitle')}
      </h2>
      {days.length === 0 ? (
        <p className="client-sub">{t('coach.client.feedEmpty', { weeks: DETAIL_WEEKS })}</p>
      ) : (
        <p className="client-sub">{t('coach.client.feedZone', { zone: timeZone })}</p>
      )}
      {days.length > 0 && (
        <ol className="feed">
          {days.map((d) => (
            <li key={d.day} className="feed-day">
              <h3 className="feed-date">{long(d.day)}</h3>
              <ol className="feed-events">
                {d.events.map((e) => (
                  <li key={eventKey(e)} className="feed-event">
                    <Event event={e} timeZone={timeZone} clientId={clientId} canReply={canReply} />
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const eventKey = (e: FeedEvent) =>
  e.kind === 'feeling'
    ? `f${String(e.feeling.id)}`
    : e.kind === 'voice'
      ? `v${String(e.voice.id)}`
      : e.kind === 'reflection'
        ? `r${String(e.reflection.id)}`
        : `d${e.day}`;

function Event({
  event: e,
  timeZone,
  clientId,
  canReply,
}: {
  event: FeedEvent;
  timeZone: string;
  clientId: string;
  canReply: boolean;
}) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(
    new Date(e.at),
  );
  const week = dayFormat(locale, { day: 'numeric', month: 'short' });
  const when = (
    <time dateTime={e.at} className="feed-time roster-data">
      {time}
    </time>
  );
  switch (e.kind) {
    case 'feeling': {
      const f = e.feeling;
      const mood = Math.min(5, Math.max(1, Math.round(f.mood))) as Mood;
      return (
        <>
          {when}
          <div className="feed-body">
            <p className="feed-line">
              <MoodGlyph mood={mood} className="feed-glyph" />
              <span>
                {t('coach.client.feeling', {
                  title: locale.startsWith('es') ? f.titleEs : f.titleEn,
                  mood: t(`mood.${String(mood)}`).toLocaleLowerCase(locale),
                })}
              </span>
            </p>
            {f.note && <p className="feed-note">{f.note}</p>}
            {e.voice.map((v) => (
              <Voice
                key={v.id}
                note={v}
                clientId={clientId}
                time={time}
                locale={locale}
                canReply={canReply}
              />
            ))}
          </div>
        </>
      );
    }
    case 'voice':
      return (
        <>
          {when}
          <div className="feed-body">
            <Voice note={e.voice} clientId={clientId} time={time} locale={locale} canReply={canReply} />
          </div>
        </>
      );
    case 'reflection': {
      const r = e.reflection;
      return (
        <>
          {when}
          <div className="feed-body">
            <p className="feed-line">
              <span>
                {t('coach.client.reflection', { week: week(r.weekStart) })}
                {r.mood !== null && <span className="feed-keep">{` · ${t(`mood.${String(r.mood)}`)}`}</span>}
              </span>
            </p>
            {r.text && <p className="feed-note">{r.text}</p>}
            {canReply && (
              <ReplyButton
                label={t('coach.messages.replyReflection')}
                onReply={() => {
                  startReply(clientId, { kind: 'reflection', id: r.id });
                }}
              />
            )}
          </div>
        </>
      );
    }
    case 'rest':
      return (
        <>
          {when}
          <div className="feed-body">
            <p className="feed-line">{t('coach.client.rest')}</p>
          </div>
        </>
      );
  }
}

/** Answers something in the feed with a message: the messages box opens on it (DECISIONS 2026-12-30). */
function ReplyButton({ label, onReply }: { label: string; onReply: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" className="btn btn-quiet feed-reply" aria-label={label} onClick={onReply}>
      {t('coach.messages.reply')}
    </button>
  );
}

function Voice({
  note,
  clientId,
  time,
  locale,
  canReply,
}: {
  note: VoiceNote;
  clientId: string;
  time: string;
  locale: string;
  canReply: boolean;
}) {
  const { t } = useTranslation();
  // A video note (DECISIONS 2026-12-28) is seen rather than heard, and goes after 30 days.
  const video = isVideo(note.mimeType);
  const keptUntil = video ? videoKeptUntil(note.createdAt) : null;
  const mark = useMarkHeard(clientId);
  // When the button the coach pressed turns into "Heard", focus moves to it (not to the page).
  const [pressed, setPressed] = useState(false);
  const heard = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (pressed && note.heard) heard.current?.focus();
  }, [pressed, note.heard]);
  return (
    <div className="feed-voice">
      <span>{t(video ? 'coach.client.video' : 'coach.client.voice')}</span>
      {video ? (
        <VideoPlayer noteId={note.id} durationSec={note.durationSec} mimeType={note.mimeType} time={time} />
      ) : (
        <VoicePlayer noteId={note.id} durationSec={note.durationSec} mimeType={note.mimeType} time={time} />
      )}
      {note.heard ? (
        <span ref={heard} tabIndex={-1} className="roster-none feed-heard-done">
          {t(video ? 'coach.client.seen' : 'coach.client.heard')}
        </span>
      ) : (
        <button
          type="button"
          className="btn btn-quiet feed-heard"
          disabled={mark.isPending}
          onClick={() => {
            setPressed(true);
            mark.mutate(note.id);
          }}
        >
          {t(video ? 'coach.client.markSeen' : 'coach.client.markHeard')}
        </button>
      )}
      {keptUntil && (
        <span className="feed-keep roster-none">
          {t('coach.client.videoKept', {
            date: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(keptUntil),
          })}
        </span>
      )}
      {canReply && (
        <ReplyButton
          label={t(video ? 'coach.messages.replyVideo' : 'coach.messages.replyVoice')}
          onReply={() => {
            startReply(clientId, { kind: 'voice', id: note.id, video, at: note.createdAt });
          }}
        />
      )}
      {mark.isError && (
        <span role="alert" className="feed-error">
          {t('coach.client.markHeardFailed')}
        </span>
      )}
    </div>
  );
}
