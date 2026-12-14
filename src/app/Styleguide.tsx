import { useTranslation } from 'react-i18next';

export default function Styleguide() {
  const { t } = useTranslation();
  return (
    <main className="p-6">
      <h1 className="text-2xl">{t('styleguide.title')}</h1>
    </main>
  );
}
