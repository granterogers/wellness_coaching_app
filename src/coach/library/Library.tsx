import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';
import { groupLibrary, titleIn, type Practice } from '@/shared/library';
import { PRACTICE_TINT } from '@/shared/practice';
import { PracticeGlyph } from '@/ui/Glyph';
import { EmptyState, ErrorState, OfflineBadge, Skeleton } from '@/ui/States';
import { usePractices } from './data';

/** Where the editor sends the coach back to, saying what it just did. */
export type LibraryNotice = { notice: 'saved' | 'archived' | 'restored' | 'deleted'; title: string };

function isNotice(state: unknown): state is LibraryNotice {
  return typeof state === 'object' && state !== null && 'notice' in state && 'title' in state;
}

/** Long enough for screen readers to have registered the empty region first. */
const NOTICE_DELAY_MS = 150;

/**
 * The coach's practice library (brief §10): every practice by type, in English and Spanish, with
 * templates first; archived ones apart. Each opens in the editor.
 */
export function Library() {
  const { t, i18n } = useTranslation();
  const practices = usePractices();
  const heading = useRef<HTMLHeadingElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const [notice, setNotice] = useState<LibraryNotice | null>(null);
  // On arrival, and whenever the page's state swaps (a retry's button goes with the error).
  useEffect(() => {
    heading.current?.focus();
  }, [practices.status]);
  // The editor's notice: taken out of history at once (Back or a reload doesn't repeat it), and
  // written into the region a moment after the page mounts, as a change, so it is announced.
  // Clearing the state re-runs the effect, so the timer lives apart and only unmounting stops it.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const state: unknown = location.state;
    if (!isNotice(state)) return;
    void navigate('.', { replace: true, state: null });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setNotice(state);
    }, NOTICE_DELAY_MS);
  }, [location.state, navigate]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  let body;
  if (practices.isPending)
    body =
      practices.fetchStatus === 'paused' ? (
        <EmptyState title={t('coach.library.offlineTitle')} body={t('coach.library.offlineBody')} />
      ) : (
        <Skeleton lines={4} label={t('coach.library.loading')} />
      );
  else if (practices.isError)
    body = (
      <ErrorState
        title={t('coach.library.errorTitle')}
        body={t('coach.library.errorBody')}
        retryLabel={t('coach.retry')}
        onRetry={() => void practices.refetch()}
      />
    );
  else {
    const { groups, archived } = groupLibrary(practices.data, i18n.language);
    body = (
      <>
        {practices.fetchStatus === 'paused' && <OfflineBadge label={t('coach.library.offlineTitle')} />}
        {groups.length === 0 && (
          <EmptyState title={t('coach.library.emptyTitle')} body={t('coach.library.emptyBody')} />
        )}
        {groups.map((g) => (
          <Group key={g.type} title={t(`practice.${g.type}`)} practices={g.practices} />
        ))}
        {archived.length > 0 && (
          <details className="library-archived">
            <summary className="client-label">
              {t('coach.library.archived', { count: archived.length })}
            </summary>
            <PracticeList practices={archived} />
          </details>
        )}
      </>
    );
  }

  return (
    <main className="coach-main library">
      <div className="library-head">
        <h1 ref={heading} tabIndex={-1} className="font-display text-title">
          {t('coach.library.title')}
        </h1>
        <span className="library-head-actions">
          <Link to="/coach/library/starter" className="btn btn-secondary library-new">
            <span>{t('coach.library.starter.button')}</span>
          </Link>
          <Link to="/coach/library/supplements" className="btn btn-secondary library-new">
            <span>{t('coach.supplements.libraryButton')}</span>
          </Link>
          <Link to="/coach/library/new" className="btn btn-primary library-new">
            <span>{t('coach.library.new')}</span>
          </Link>
        </span>
      </div>
      <p className="client-sub library-intro">{t('coach.library.intro')}</p>
      {/* Empty when the page mounts; the notice arrives as a change, so it is announced. */}
      <p role="status" className="library-notice">
        {notice && t(`coach.library.notice.${notice.notice}`, { title: notice.title })}
      </p>
      {body}
    </main>
  );
}

function Group({ title, practices }: { title: string; practices: Practice[] }) {
  const id = useId();
  return (
    <section className="library-group" aria-labelledby={id}>
      <h2 id={id} className="client-label">
        {title}
      </h2>
      <PracticeList practices={practices} />
    </section>
  );
}

function PracticeList({ practices }: { practices: Practice[] }) {
  const { t, i18n } = useTranslation();
  const es = i18n.language.startsWith('es');
  return (
    <ul className="library-list">
      {practices.map((p) => (
        <li key={p.id} className="library-row">
          <span
            className="library-tint"
            // Archived: the type's glyph without its fill.
            style={
              p.archivedAt === null
                ? { background: `var(--tint-${String(PRACTICE_TINT[p.type])})` }
                : undefined
            }
            aria-hidden="true"
          >
            <PracticeGlyph type={p.type} />
          </span>
          <span className="library-names">
            <Link to={`/coach/library/${p.id}`} className="library-title">
              {titleIn(p, i18n.language)}
            </Link>
            <span className="client-sub" lang={es ? 'en' : 'es'}>
              {es ? p.titleEn : p.titleEs}
            </span>
          </span>
          <span className="library-facts">
            {p.isTemplate && <span className="library-template">{t('coach.library.template')}</span>}
            <span className="roster-data">{t('coach.library.minutes', { count: p.durationMin })}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
