import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { pendingUpdate, UPDATE_READY } from './update';

/**
 * "A fresh version is ready" (ARCHITECTURE: `registerType: 'prompt'` + update toast). Refresh lets
 * the waiting version take over and reloads (writes still to send are kept on the device); Later
 * hides it until the next version, the app's next start, or another window applying this one (this
 * window's code is then out of date, and Refresh just reloads it). At the foot, stacked above Today's undo so neither hides the other.
 */
export function UpdatePrompt() {
  const { t } = useTranslation();
  const [apply, setApply] = useState(pendingUpdate);
  const [applying, setApplying] = useState(false);
  useEffect(() => {
    const onReady = () => {
      setApply(pendingUpdate);
      setApplying(false); // a newer version replaced the one being applied
    };
    window.addEventListener(UPDATE_READY, onReady);
    return () => {
      window.removeEventListener(UPDATE_READY, onReady);
    };
  }, []);
  return (
    <div className="snackbar-slot update-slot" aria-live="polite">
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
          <button
            type="button"
            className="snackbar-action snackbar-action-quiet"
            onClick={() => {
              setApply(null);
            }}
          >
            {t('update.later')}
          </button>
        </div>
      )}
    </div>
  );
}
