import { useTranslation } from 'react-i18next';
import { ErrorState } from '@/ui/States';

/**
 * When a screen can't load (its code didn't arrive: offline before it was saved on the device, or a
 * release replaced it), say so calmly and offer a reload, rather than leaving the screen blank.
 */
export function RouteError() {
  const { t } = useTranslation();
  return (
    <main className="screen">
      <ErrorState
        heading
        title={t('ui.errorTitle')}
        body={t('ui.screenErrorBody')}
        retryLabel={t('ui.retry')}
        onRetry={() => {
          location.reload();
        }}
      />
    </main>
  );
}
