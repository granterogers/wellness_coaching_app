import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

type UpdateReady = CustomEvent<{ apply: () => void }>;

/**
 * "A fresh version is ready" (ARCHITECTURE: `registerType: 'prompt'` + update toast). The service
 * worker registration announces a waiting version (`gr:update-ready`, src/app/sw-register.ts);
 * Refresh lets it take over and reloads. Shown at the top, so it never sits on Today's undo. Writes
 * still to send are kept on the device, so a reload loses nothing saved.
 */
export function UpdatePrompt() {
  const { t } = useTranslation();
  const [apply, setApply] = useState<(() => void) | null>(null);
  const [applying, setApplying] = useState(false);
  useEffect(() => {
    const onReady = (event: Event) => {
      const fn = (event as UpdateReady).detail.apply;
      setApply(() => fn);
    };
    window.addEventListener('gr:update-ready', onReady);
    return () => {
      window.removeEventListener('gr:update-ready', onReady);
    };
  }, []);
  return (
    <div className="snackbar-slot update-slot" role="status">
      {apply && (
        <div className="snackbar">
          <span>{t('update.ready')}</span>
          <button
            type="button"
            className="snackbar-action"
            disabled={applying}
            onClick={() => {
              setApplying(true);
              apply();
            }}
          >
            {t('update.reload')}
          </button>
        </div>
      )}
    </div>
  );
}
