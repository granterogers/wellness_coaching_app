import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { pendingUpdate, UPDATE_READY } from './update';

/** Follows the waiting version: announced through UPDATE_READY, each a new apply function. */
function subscribe(onChange: () => void): () => void {
  window.addEventListener(UPDATE_READY, onChange);
  return () => {
    window.removeEventListener(UPDATE_READY, onChange);
  };
}

/**
 * "A fresh version is ready" (ARCHITECTURE: `registerType: 'prompt'` + update toast). Refresh lets
 * the waiting version take over and reloads (writes still to send are kept on the device); Later
 * hides it until the next version, the app's next start, or another window applying this one (this
 * window's code is then out of date, and Refresh just reloads it). At the foot, stacked above Today's undo so neither hides the other.
 */
export function UpdatePrompt() {
  const { t } = useTranslation();
  // Nothing while drawn ahead or adopted (sign-in drawn at build, DECISIONS 2026-12-29, had no
  // waiting version), so the browser's first render matches the page; the waiting version once
  // mounted.
  const waiting = useSyncExternalStore(subscribe, pendingUpdate, () => null);
  // The version Later hid, and the one being applied (a newer one replaces either).
  const [hidden, setHidden] = useState<(() => void) | null>(null);
  const [applying, setApplying] = useState<(() => void) | null>(null);
  const apply = waiting === hidden ? null : waiting;
  return (
    <div className="snackbar-slot update-slot" aria-live="polite">
      {apply && (
        <div className="snackbar">
          <span>{t('update.ready')}</span>
          <button
            type="button"
            className="snackbar-action"
            disabled={applying === apply}
            onClick={() => {
              setApplying(() => apply);
              apply();
            }}
          >
            {t('update.reload')}
          </button>
          <button
            type="button"
            className="snackbar-action snackbar-action-quiet"
            onClick={() => {
              setHidden(() => apply);
            }}
          >
            {t('update.later')}
          </button>
        </div>
      )}
    </div>
  );
}
