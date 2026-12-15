import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/ui/States';

export function Sessions() {
  const { t } = useTranslation();
  return (
    <main className="client-page">
      <h1 className="font-display text-title">{t('sessions.title')}</h1>
      <EmptyState title={t('sessions.empty')} />
    </main>
  );
}
