import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

export function NotFound() {
  const { t } = useTranslation();
  return (
    <main className="p-6">
      <h1 className="font-display text-title">{t('notFound.title')}</h1>
      <Link to="/today" className="text-accent underline">
        {t('notFound.home')}
      </Link>
    </main>
  );
}
