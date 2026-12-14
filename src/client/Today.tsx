import { useTranslation } from 'react-i18next';

export function Today() {
  const { t } = useTranslation();
  return (
    <main className="p-6">
      <h1 className="font-display text-title">{t('today.title')}</h1>
      <p className="text-muted">{t('today.empty')}</p>
    </main>
  );
}
