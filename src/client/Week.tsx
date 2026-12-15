import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/ui/States';

export function Week() {
  const { t } = useTranslation();
  return (
    <main className="client-page">
      <h1 className="font-display text-title">{t('week.title')}</h1>
      <EmptyState title={t('week.empty')} />
    </main>
  );
}
