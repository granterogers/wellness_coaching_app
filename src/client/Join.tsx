import { useTranslation } from 'react-i18next';

export function Join() {
  const { t } = useTranslation();
  return (
    <main className="p-6">
      <h1 className="font-display text-title">{t('join.title')}</h1>
    </main>
  );
}
