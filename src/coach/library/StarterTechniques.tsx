import { Fragment, useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { PRACTICE_TINT, PRACTICE_TYPES, type PracticeType } from '@/shared/practice';
import { Illustration } from '@/ui/Illustration';
import { usePractices } from './data';
import { STARTER, type StarterTechnique } from './starter';

/**
 * The starter set (DECISIONS 2026-12-26): techniques drafted from published research, each with why
 * it helps and the studies behind it. Each opens as a new practice for the coach to check, change
 * and save as their own; nothing here is in the library, or reaches a client, until they do.
 */
export function StarterTechniques() {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const practices = usePractices();
  useEffect(() => {
    heading.current?.focus();
  }, []);
  // Already in the library (current, by either title): said beside it, still offered.
  const have = new Set(
    (practices.data ?? [])
      .filter((p) => p.archivedAt === null)
      .flatMap((p) => [p.titleEn.trim().toLowerCase(), p.titleEs.trim().toLowerCase()]),
  );
  const groups = PRACTICE_TYPES.map((type) => ({
    type,
    items: STARTER.filter((s) => s.type === type),
  })).filter((g) => g.items.length > 0);
  return (
    <main className="coach-main library starter">
      <Link to="/coach/library" className="client-back">
        {t('coach.library.back')}
      </Link>
      <h1 ref={heading} tabIndex={-1} className="font-display text-title">
        {t('coach.library.starter.title')}
      </h1>
      <p className="client-sub library-intro">{t('coach.library.starter.intro')}</p>
      {groups.map((g) => (
        <Group
          key={g.type}
          type={g.type}
          items={g.items}
          have={(s) => have.has(s.titleEn.toLowerCase()) || have.has(s.titleEs.toLowerCase())}
        />
      ))}
    </main>
  );
}

function Group({
  type,
  items,
  have,
}: {
  type: PracticeType;
  items: StarterTechnique[];
  have: (s: StarterTechnique) => boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section className="library-group" aria-labelledby={id}>
      <h2 id={id} className="starter-type">
        {t(`practice.${type}`)}
      </h2>
      <ul className="starter-list">
        {items.map((s) => (
          <Technique key={s.key} s={s} inLibrary={have(s)} />
        ))}
      </ul>
    </section>
  );
}

function Technique({ s, inLibrary }: { s: StarterTechnique; inLibrary: boolean }) {
  const { t, i18n } = useTranslation();
  const es = i18n.language.startsWith('es');
  const titleId = useId();
  const facts = [
    t('coach.library.minutes', { count: s.durationMin }),
    s.daypart && t(`coach.library.guide.${s.daypart}`),
    s.timer === 'breath' && s.breathPattern
      ? `${t('coach.library.guide.breath')} ${s.breathPattern.join('-')}`
      : s.timer === 'countdown' && t('coach.library.guide.countdown'),
  ].filter((f): f is string => typeof f === 'string' && f !== '');
  return (
    <li className="starter-item" aria-labelledby={titleId}>
      <span
        className="starter-drawing"
        style={{ background: `var(--tint-${String(PRACTICE_TINT[s.type])})` }}
        aria-hidden="true"
      >
        <Illustration name={s.illustration} />
      </span>
      <div className="starter-body">
        <h3 id={titleId} className="starter-title">
          {es ? s.titleEs : s.titleEn}
        </h3>
        <p className="client-sub starter-facts">
          <span lang={es ? 'en' : 'es'}>{es ? s.titleEn : s.titleEs}</span>
          {facts.map((f) => (
            <Fragment key={f}>
              {' '}
              <span>{f}</span>
            </Fragment>
          ))}
        </p>
        {inLibrary && <p className="client-sub">{t('coach.library.starter.inLibrary')}</p>}
        <p className="starter-benefits">{es ? s.benefitsEs : s.benefitsEn}</p>
        <details className="starter-studies">
          <summary>{t('coach.library.starter.studies', { count: s.research.length })}</summary>
          <ul>
            {s.research.map((r) => (
              <li key={r.url}>
                <a href={r.url} target="_blank" rel="noopener noreferrer" lang="en">
                  {r.title}
                  <span className="sr-only">{t('guide.newTab')}</span>
                </a>
              </li>
            ))}
          </ul>
        </details>
      </div>
      <Link
        to={`/coach/library/new?starter=${encodeURIComponent(s.key)}`}
        className="btn btn-secondary library-new starter-review"
        aria-describedby={titleId}
      >
        <span>{t('coach.library.starter.review')}</span>
      </Link>
    </li>
  );
}
