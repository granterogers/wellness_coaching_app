import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

/** An address in the coach area that leads nowhere: back to the clients, focus on the heading. */
export function CoachNotFound() {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <main className="coach-main">
      <h1 ref={heading} tabIndex={-1} className="font-display text-title">
        {t('coach.notFound.title')}
      </h1>
      <p>
        <Link to="/coach" className="coach-not-found-link text-accent underline">
          {t('coach.notFound.home')}
        </Link>
      </p>
    </main>
  );
}
