import { useTranslation } from 'react-i18next';

export function Loading() {
  const { t } = useTranslation();
  return (
    <p role="status" className="app-loading p-6 text-muted">
      {t('app.loading')}
    </p>
  );
}
