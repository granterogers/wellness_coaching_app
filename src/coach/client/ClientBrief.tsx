import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Link, useParams } from 'react-router';
import { formatLocale } from '@/i18n';
import { EXCERPT_LONG, EXCERPT_SHORT, excerpt, sessionBrief, type Fortnight } from '@/shared/brief';
import { Button } from '@/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { FlagList, LastActive, Programme, formatMood } from '../roster/Roster';
import { dayFormat } from './ClientDetail';
import { HealthSection } from './HealthSection';
import { ClientNotFound, useClientDetail, type ClientDetailData } from './data';
import { manageState } from './manage';
import { useCoachNotes } from './notes';
import { useCheckin } from './checkin';
import { briefCheckin } from '@/shared/checkin';
import type { LocalDate } from '@/shared/time';

/** The coach's own notes the brief carries, newest first. */
const BRIEF_COACH_NOTES = 3;

/**
 * The printable pre-session brief (brief §10): one page to read before a session, from what the
 * client page already read (the coach's RLS decides what is in it). Prints without the app's bar
 * and buttons.
 */
export function ClientBrief() {
  const { clientId = '' } = useParams();
  const { t } = useTranslation();
  const detail = useClientDetail(clientId);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [clientId, detail.isPending]);
  const name = detail.data?.entry.name;
  // Printed headers and a saved PDF take the page's title: name the brief after the client.
  useEffect(() => {
    if (!name) return;
    const before = document.title;
    document.title = t('coach.brief.title', { name });
    return () => {
      document.title = before;
    };
  }, [name, t]);

  let body;
  if (detail.isPending) body = <Skeleton lines={4} label={t('coach.client.loading')} />;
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
  else body = <Brief data={detail.data} clientId={clientId} />;

  return (
    <main className="coach-main client brief">
      <div className="brief-actions">
        <Link to={`/coach/clients/${clientId}`} className="client-back">
          {t('coach.brief.back')}
        </Link>
        {detail.isSuccess && (
          <Button
            variant="secondary"
            onClick={() => {
              window.print();
            }}
          >
            {t('coach.brief.print')}
          </Button>
        )}
      </div>
      <h1 ref={heading} tabIndex={-1} className="font-display text-title">
        {name ? t('coach.brief.title', { name }) : t('coach.client.loading')}
      </h1>
      {body}
    </main>
  );
}

function Brief({ data, clientId }: { data: ClientDetailData; clientId: string }) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const { entry, summary, window } = data;
  const long = dayFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const short = dayFormat(locale, { day: 'numeric', month: 'short' });
  const programme = data.programmes.find((p) => p.id === summary.programmeId);
  const b = sessionBrief({
    items: data.items,
    restDays: data.restDays.map((r) => r.day),
    feelings: data.feelings,
    reflections: data.reflections,
    today: window.to,
    underWay: !data.ended,
    language: i18n.language,
  });
  const es = i18n.language.startsWith('es');
  return (
    <>
      <p className="client-sub brief-as-of">{t('coach.brief.asOf', { day: long(window.to) })}</p>
      <section className="client-facts" aria-label={t('coach.client.factsLabel')}>
        <dl className="client-dl">
          <div>
            <dt>{t('coach.client.status')}</dt>
            <dd>{t(`coach.roster.status.${manageState(summary.status, summary.member === true)}`)}</dd>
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
          <p className="brief-section client-sub">
            {summary.status === 'invited'
              ? t('coach.client.notSharedInvite')
              : t('coach.client.notSharedConsent')}
          </p>
          <CoachNotes clientId={clientId} />
        </>
      ) : (
        <>
          {/* What keeps their practices safe comes first. */}
          <HealthSection
            key={clientId}
            clientId={clientId}
            updated={summary.healthUpdated}
            timeZone={summary.timeZone}
            showEarlier={false}
            className="brief-section"
          />

          <section className="brief-section" aria-labelledby="brief-fortnight">
            <h2 id="brief-fortnight" className="client-label">
              {t('coach.brief.fortnight')}
            </h2>
            <ul className="brief-list">
              <li>{practiceLine(b.last, b.before, t)}</li>
              {b.last.restDays > 0 && <li>{t('coach.brief.rest', { count: b.last.restDays })}</li>}
              <li>{moodLine(b.last, b.before, locale, t)}</li>
            </ul>
          </section>

          <section className="brief-section" aria-labelledby="brief-ask">
            <h2 id="brief-ask" className="client-label">
              {t('coach.brief.ask')}
            </h2>
            <p className={b.slipping === null ? 'client-sub' : undefined}>
              {b.slipping === null
                ? t('coach.brief.askNone')
                : t('coach.brief.slipping', {
                    title: b.slipping.title,
                    done: b.slipping.done + b.slipping.partial,
                    count: b.slipping.due,
                  })}
            </p>
          </section>

          {/* The coach's own notes before the client's words: the part that varies in length runs over. */}
          <CoachNotes clientId={clientId} />

          <section className="brief-section" aria-labelledby="brief-said">
            <h2 id="brief-said" className="client-label">
              {t('coach.brief.said')}
            </h2>
            {b.said.length === 0 ? (
              <p className="client-sub">{t('coach.brief.saidNone')}</p>
            ) : (
              <ul className="brief-quotes">
                {b.said.map((f) => (
                  <li key={f.id}>
                    <p className="brief-meta">
                      {short(f.day)} ·{' '}
                      {t('coach.client.feeling', {
                        title: es ? f.titleEs : f.titleEn,
                        mood: t(`mood.${String(f.mood)}`).toLocaleLowerCase(locale),
                      })}
                    </p>
                    <p className="brief-quote">{excerpt(f.note ?? '', EXCERPT_SHORT)}</p>
                  </li>
                ))}
              </ul>
            )}
            {b.saidCount > b.said.length && (
              <p className="client-sub">
                {t('coach.brief.saidMore', { count: b.saidCount - b.said.length })}
              </p>
            )}
          </section>

          <BriefWeek clientId={clientId} since={window.from} today={window.to} reflection={b.reflection} />
        </>
      )}
    </>
  );
}

function practiceLine(last: Fortnight, before: Fortnight, t: TFunction) {
  if (last.scheduled === 0) return t('coach.brief.practiceNone');
  const now = t('coach.brief.practice', { practised: last.practised, count: last.scheduled });
  if (before.scheduled === 0) return now;
  return `${now} ${t('coach.brief.practiceBefore', { practised: before.practised, count: before.scheduled })}`;
}

function moodLine(last: Fortnight, before: Fortnight, locale: string, t: TFunction) {
  if (last.mood === null) return t('coach.brief.moodNone');
  const now = t('coach.brief.mood', { mood: formatMood(last.mood, locale) });
  if (before.mood === null) return now;
  return `${now} ${t('coach.brief.moodBefore', { mood: formatMood(before.mood, locale) })}`;
}

function CoachNotes({ clientId }: { clientId: string }) {
  const { t, i18n } = useTranslation();
  const notes = useCoachNotes(clientId);
  const locale = formatLocale(i18n.language);
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <section className="brief-section" aria-labelledby="brief-notes">
      <h2 id="brief-notes" className="client-label">
        {t('coach.brief.notes')}
      </h2>
      {notes.isPending ? (
        <Skeleton lines={2} label={t('coach.notes.loading')} />
      ) : notes.isError ? (
        <p className="client-sub">{t('coach.notes.loadFailed')}</p>
      ) : notes.data.length === 0 ? (
        <p className="client-sub">{t('coach.notes.empty')}</p>
      ) : (
        <ul className="brief-quotes">
          {notes.data.slice(0, BRIEF_COACH_NOTES).map((n, i) => (
            <li key={n.id}>
              <p className="brief-meta">{date.format(new Date(n.createdAt))}</p>
              {/* The newest at more length; older ones shorter. In full on their page. */}
              <p className="brief-quote">{excerpt(n.body, i === 0 ? EXCERPT_LONG : EXCERPT_SHORT)}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The latest weekly reflection, and the latest week's answers to the coach's weekly questions
 * (DECISIONS 2026-12-30), each scale with the week before's. The same week: one section, the
 * answers under the reflection's words, so the page holds; otherwise each its own.
 */
function BriefWeek({
  clientId,
  since,
  today,
  reflection,
}: {
  clientId: string;
  since: LocalDate;
  today: LocalDate;
  reflection: { weekStart: LocalDate; text: string | null } | null;
}) {
  const { t, i18n } = useTranslation();
  const checkin = useCheckin(clientId, since);
  const short = dayFormat(formatLocale(i18n.language), { day: 'numeric', month: 'short' });
  const c = checkin.data ? briefCheckin(checkin.data.answers, today) : null;
  const answers = c && (
    <ul className="brief-list">
      {c.rows.map((r) => (
        // One line each: the question, muted, then the answer (words cut short, as quotes are).
        <li key={r.id}>
          <span className="brief-meta">{r.prompt}</span>{' '}
          {r.scale !== null
            ? [
                r.scale === 1 || r.scale === 5
                  ? t('coach.checkin.briefScaleWord', {
                      n: r.scale,
                      word: r.scale === 1 ? r.lowLabel : r.highLabel,
                    })
                  : t('coach.checkin.briefScale', { n: r.scale }),
                r.previous !== null ? t('coach.checkin.briefBefore', { n: r.previous }) : '',
              ]
                .filter(Boolean)
                .join(' · ')
            : excerpt(r.answer ?? '', EXCERPT_SHORT)}
        </li>
      ))}
    </ul>
  );
  const together = reflection !== null && c !== null && c.weekStart === reflection.weekStart;
  return (
    <>
      {reflection && (
        <section className="brief-section" aria-labelledby="brief-reflection">
          <h2 id="brief-reflection" className="client-label">
            {t('coach.client.reflection', { week: short(reflection.weekStart) })}
          </h2>
          <p className="brief-quote">{excerpt(reflection.text ?? '', EXCERPT_LONG)}</p>
          {together && answers}
        </section>
      )}
      {c && !together && (
        <section className="brief-section" aria-labelledby="brief-checkin">
          <h2 id="brief-checkin" className="client-label">
            {t('coach.checkin.brief', { week: short(c.weekStart) })}
          </h2>
          {answers}
        </section>
      )}
    </>
  );
}
