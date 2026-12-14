import { useTranslation } from 'react-i18next';

export default function CoachApp() {
  const { t } = useTranslation();
  return (
    <main className="p-6">
      <h1 className="text-2xl">{t('coach.title')}</h1>
    </main>
  );
}
