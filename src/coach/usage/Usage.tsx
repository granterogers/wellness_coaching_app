import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import { Button } from '@/ui/Button';
import { EmptyState, ErrorState, OfflineBadge, Skeleton } from '@/ui/States';
import { useVideoSpace } from '../library/data';
import { useUsage, type Usage as UsageFigures } from './data';
import { formatBytes, formatCount, isNear, LIMITS } from './limits';

/**
 * How close the app is to its free plans' limits (brief §10, §16): database and file storage,
 * emails sent and Edge Function calls, and the coach's room for demo videos (DECISIONS 2026-12-29).
 * Nothing about a client.
 */
export function Usage() {
  const { t } = useTranslation();
  const usage = useUsage();
  const heading = useRef<HTMLHeadingElement>(null);
  // On arrival, and when a retry from the error state takes its button away. Not when figures
  // first arrive: a coach already moving through the page keeps their place.
  const retried = useRef(false);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (retried.current && usage.isSuccess) {
      retried.current = false;
      heading.current?.focus();
    }
  }, [usage.isSuccess]);

  let body;
  if (usage.isPending)
    body =
      usage.fetchStatus === 'paused' ? (
        <EmptyState title={t('coach.usage.offlineTitle')} body={t('coach.usage.offlineBody')} />
      ) : (
        <Skeleton lines={4} label={t('coach.usage.loading')} />
      );
  // Figures already shown stay through a failed refresh, with a line saying so.
  else if (usage.isError && usage.data === undefined)
    body = (
      <ErrorState
        title={t('coach.usage.errorTitle')}
        body={t('coach.usage.errorBody')}
        retryLabel={t('coach.retry')}
        onRetry={() => {
          retried.current = true;
          void usage.refetch();
        }}
      />
    );
  else
    body = (
      <>
        {usage.fetchStatus === 'paused' && <OfflineBadge label={t('coach.usage.offlineTitle')} />}
        <Figures figures={usage.data} />
        {/* The answer to "Check again" sits beside it, so nothing above moves. */}
        <div className="usage-foot">
          <Button variant="quiet" loading={usage.isFetching} onClick={() => void usage.refetch()}>
            {t('coach.usage.refresh')}
          </Button>
          <p className="client-sub" role="alert">
            {usage.isError && !usage.isFetching ? t('coach.usage.refreshFailed') : ''}
          </p>
        </div>
        <Footnotes countedSince={usage.data.countedSince} />
      </>
    );

  return (
    <main className="coach-main usage">
      <header className="usage-head">
        <h1 ref={heading} tabIndex={-1} className="font-display text-title">
          {t('coach.usage.title')}
        </h1>
        <p className="client-sub">{t('coach.usage.intro')}</p>
      </header>
      {body}
    </main>
  );
}

function Figures({ figures }: { figures: UsageFigures }) {
  const { t, i18n } = useTranslation();
  const lang = formatLocale(i18n.language);
  const bytes = (n: number) => formatBytes(n, lang);
  const count = (n: number) => formatCount(n, lang);
  // The demo videos' room is the database's own figure (practice_video_space); shown once it loads.
  const videos = useVideoSpace().data;
  const rows = [
    {
      key: 'database',
      used: bytes(figures.databaseBytes),
      limit: bytes(LIMITS.databaseBytes),
      near: isNear(figures.databaseBytes, LIMITS.databaseBytes) ? 'near' : null,
      note: t('coach.usage.databaseNote'),
    },
    {
      key: 'storage',
      used: bytes(figures.storageBytes),
      limit: bytes(LIMITS.storageBytes),
      near: isNear(figures.storageBytes, LIMITS.storageBytes) ? 'near' : null,
      note: t('coach.usage.storageNote'),
    },
    ...(videos
      ? [
          {
            key: 'videos',
            used: bytes(videos.used),
            limit: bytes(videos.cap),
            near: isNear(videos.used, videos.cap) ? 'near' : null,
            note: t('coach.usage.videosNote'),
          },
        ]
      : []),
    {
      key: 'emails',
      used: count(figures.emailsToday),
      limit: count(LIMITS.emailsDay),
      near: isNear(figures.emailsToday, LIMITS.emailsDay)
        ? 'nearDay'
        : isNear(figures.emailsMonth, LIMITS.emailsMonth)
          ? 'nearMonth'
          : null,
      note: t('coach.usage.emailsNote', {
        used: count(figures.emailsMonth),
        limit: count(LIMITS.emailsMonth),
      }),
    },
    {
      key: 'calls',
      used: count(figures.callsMonth),
      limit: count(LIMITS.callsMonth),
      near: isNear(figures.callsMonth, LIMITS.callsMonth) ? 'nearMonth' : null,
      note: t('coach.usage.callsNote', { today: count(figures.callsToday) }),
    },
  ];
  return (
    <dl className="usage-dl">
      {rows.map((r) => (
        <div key={r.key} className="usage-row">
          <dt className="client-label">{t(`coach.usage.${r.key}`)}</dt>
          <dd className="usage-figure">{t('coach.usage.of', { used: r.used, limit: r.limit })}</dd>
          <dd className="client-sub">{r.note}</dd>
          {r.near && <dd className="usage-near">{t(`coach.usage.${r.near}`)}</dd>}
        </div>
      ))}
    </dl>
  );
}

function Footnotes({ countedSince }: { countedSince: string | null }) {
  const { t, i18n } = useTranslation();
  const lang = formatLocale(i18n.language);
  return (
    <div className="usage-notes">
      <p className="client-sub">
        {countedSince === null
          ? t('coach.usage.notCounted')
          : t('coach.usage.countedSince', {
              day: new Intl.DateTimeFormat(lang, {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
              }).format(new Date(`${countedSince}T12:00:00Z`)),
            })}
      </p>
      <p className="client-sub">{t('coach.usage.signInCodes')}</p>
    </div>
  );
}
