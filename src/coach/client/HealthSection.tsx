import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import type { ScreeningField, ScreeningVersion } from '@/shared/screening';
import { Button } from '@/ui/Button';
import { Skeleton } from '@/ui/States';
import { useMarkHealthSeen, useScreenings } from './health';

const QUESTIONS: readonly Exclude<ScreeningField, 'details'>[] = ['injury', 'condition', 'pregnant'];

/**
 * The client's answers to the health questions (brief §6), with what changed since the version
 * before and, on the client page, the earlier versions. Shown only with consent. Opening it while
 * "Health info updated" is raised tells the server the coach has seen the version shown, once, on
 * the first load: a version that arrives while the page sits open is not marked seen, so the flag
 * comes back for it.
 */
export function HealthSection({
  clientId,
  updated,
  timeZone,
  showEarlier,
  className = 'client-section',
}: {
  clientId: string;
  /** "Health info updated" is raised for this client. */
  updated: boolean;
  timeZone: string;
  showEarlier: boolean;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const health = useScreenings(clientId);
  const { mutate } = useMarkHealthSeen(clientId);
  const [earlierOpen, setEarlierOpen] = useState(false);
  const loaded = health.isSuccess;
  const current = health.data?.current.screening.id;
  // Decided once per visit, at the first load: later refetches (pulses) never mark anything.
  const decided = useRef(false);
  useEffect(() => {
    if (!loaded || decided.current) return;
    decided.current = true;
    if (updated && current !== undefined) mutate(current);
  }, [loaded, updated, current, mutate]);

  const date = new Intl.DateTimeFormat(formatLocale(i18n.language), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone,
  });
  const when = (v: ScreeningVersion) =>
    t(v.screening.basedOnId === null ? 'coach.health.shared' : 'coach.health.updated', {
      day: date.format(new Date(v.screening.createdAt)),
    });

  return (
    <section className={`${className} client-health`} aria-labelledby={titleId}>
      <h2 id={titleId} ref={heading} tabIndex={-1} className="client-label">
        {t('coach.health.title')}
      </h2>
      {health.isPending ? (
        <Skeleton lines={3} label={t('coach.health.loading')} />
      ) : health.isError ? (
        <div className="client-points-error">
          <p className="client-sub">{t('coach.health.loadFailed')}</p>
          <Button
            variant="quiet"
            onClick={() =>
              void health.refetch().then((r) => {
                if (r.isSuccess) heading.current?.focus();
              })
            }
          >
            {t('coach.retry')}
          </Button>
        </div>
      ) : health.data === null ? (
        <p className="client-sub">{t('coach.health.none')}</p>
      ) : (
        <>
          <p className="client-sub">{when(health.data.current)}</p>
          <Answers version={health.data.current} />
          {showEarlier && health.data.earlier.length > 0 && (
            <details
              className="client-health-earlier"
              onToggle={(e) => {
                setEarlierOpen(e.currentTarget.open);
              }}
            >
              <summary>
                {earlierOpen
                  ? t('coach.health.hideEarlier', { count: health.data.earlier.length })
                  : t('coach.health.earlier', { count: health.data.earlier.length })}
              </summary>
              <ol>
                {health.data.earlier.map((v) => (
                  <li key={v.screening.id}>
                    <p className="client-sub">{when(v)}</p>
                    <Answers version={v} />
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function Answers({ version }: { version: ScreeningVersion }) {
  const { t } = useTranslation();
  const { screening: s, changed } = version;
  const answer = (yes: boolean) => t(yes ? 'coach.health.yes' : 'coach.health.no');
  return (
    <dl className="client-health-answers">
      {QUESTIONS.map((q) => (
        <div key={q} className={changed.includes(q) ? 'client-health-changed' : undefined}>
          <dt>{t(`coach.health.${q}`)}</dt>
          <dd className={s[q] ? 'client-health-yes' : undefined}>
            {answer(s[q])}
            {/* A yes/no that changed was the other answer before. */}
            {changed.includes(q) && (
              <span className="client-health-was"> · {t('coach.health.was', { answer: answer(!s[q]) })}</span>
            )}
          </dd>
        </div>
      ))}
      <div className={changed.includes('details') ? 'client-health-changed' : undefined}>
        <dt>
          {t('coach.health.details')}
          {changed.includes('details') && (
            <span className="client-health-was"> · {t('coach.health.detailsChanged')}</span>
          )}
        </dt>
        <dd className={s.details === null ? 'client-health-none' : 'client-health-words'}>
          {s.details ?? t('coach.health.detailsNone')}
        </dd>
      </div>
    </dl>
  );
}
