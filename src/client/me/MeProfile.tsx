import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/ui/Avatar';
import { Button } from '@/ui/Button';
import { useOffline } from '../useOffline';
import type { PhotoResult } from './photo';

// The code that makes and saves a photo loads only when it's needed (a finger on the button starts
// it, so it is usually here by the time a picture is chosen).
const photoCode = () => import('./photo');

const MESSAGE: Record<PhotoResult, string> = {
  saved: 'me.photo.saved',
  removed: 'me.photo.removed',
  'not-image': 'me.photo.notImage',
  'too-big': 'me.photo.tooBig',
  offline: 'me.photo.offline',
  failed: 'me.photo.failed',
};

/**
 * The top of Me (DECISIONS 2026-12-29): the client's photo, or their initial, with their name, and
 * Add a photo / Change photo / Remove photo. A picture comes from the camera or the library (the
 * phone offers both for `accept="image/*"`). Removing asks first. Offline, the buttons wait for a
 * connection and say so.
 */
export function MeProfile({ name, photoPath }: { name: string; photoPath: string | null }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const offline = useOffline();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState<{ key: string; n: number } | null>(null);
  const question = useRef<HTMLParagraphElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const refocus = useRef(false);
  const firstButton = () => actions.current?.querySelector('button')?.focus();
  useEffect(() => {
    // Focus follows the step: the question when it opens, the row's first button when it closes.
    if (confirming) question.current?.focus();
    else if (opened.current) firstButton();
    opened.current = confirming;
  }, [confirming]);
  const group = useRef<HTMLDivElement>(null);
  const removing = busy === 'remove';
  useEffect(() => {
    // Escape keeps the photo, as Keep does (wherever focus is in the question).
    const el = group.current;
    if (!confirming || removing || !el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setConfirming(false);
    };
    el.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('keydown', onKey);
    };
  }, [confirming, removing]);
  useEffect(() => {
    // The button is disabled while a photo saves, which drops focus: once it's done, focus goes
    // back to it (unless the person has moved on to something else).
    if (busy !== null || !refocus.current) return;
    refocus.current = false;
    const at = document.activeElement;
    if (at === null || at === document.body) firstButton();
  }, [busy]);
  const say = (key: string) => {
    setStatus((s) => ({ key, n: (s?.n ?? 0) + 1 }));
  };
  const warm = () => {
    void photoCode().catch(() => undefined);
  };
  const choose = () => {
    setStatus(null);
    input.current?.click();
  };
  const chosen = async (file: File) => {
    refocus.current = true;
    setBusy('save');
    const result = await photoCode()
      .then((m) => m.savePhoto(file))
      .catch(() => 'failed' as const);
    setBusy(null);
    say(MESSAGE[result]);
  };
  const remove = async () => {
    setBusy('remove');
    const result = await photoCode()
      .then((m) => m.removePhoto())
      .catch(() => 'failed' as const);
    setBusy(null);
    setConfirming(false);
    say(result === 'failed' ? 'me.photo.removeFailed' : MESSAGE[result]);
  };
  const has = photoPath !== null;
  const offlineHint = offline ? `${id}-offline` : undefined;

  return (
    <section className="me-profile" aria-labelledby={`${id}-name`}>
      <Avatar name={name} photoPath={photoPath} size="me" locale={i18n.language} />
      <div className="me-profile-body">
        <h2 id={`${id}-name`} className="me-section-title">
          {name}
        </h2>
        <p className="field-hint">{t('me.photo.hint')}</p>
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Cleared, so choosing the same picture again still counts as a choice.
            e.target.value = '';
            if (file) void chosen(file);
          }}
        />
        <div ref={actions} className="me-profile-actions">
          {confirming ? (
            <div ref={group} className="me-confirm" role="group" aria-labelledby={`${id}-q`}>
              <p id={`${id}-q`} ref={question} tabIndex={-1}>
                {t('me.photo.removeQuestion')}
              </p>
              <Button
                variant="secondary"
                loading={busy === 'remove'}
                disabled={offline}
                aria-describedby={offlineHint}
                onClick={() => void remove()}
              >
                {t('me.photo.removeConfirm')}
              </Button>
              <Button
                variant="quiet"
                disabled={busy !== null}
                onClick={() => {
                  setConfirming(false);
                }}
              >
                {t('me.photo.keep')}
              </Button>
            </div>
          ) : (
            <>
              <Button
                variant="secondary"
                loading={busy === 'save'}
                disabled={offline || busy !== null}
                aria-describedby={offlineHint}
                onPointerDown={warm}
                onFocus={warm}
                onClick={choose}
              >
                {t(has ? 'me.photo.change' : 'me.photo.add')}
              </Button>
              {has && (
                <Button
                  variant="quiet"
                  disabled={offline || busy !== null}
                  aria-describedby={offlineHint}
                  onPointerDown={warm}
                  onClick={() => {
                    setStatus(null);
                    setConfirming(true);
                  }}
                >
                  {t('me.photo.remove')}
                </Button>
              )}
            </>
          )}
        </div>
        {offline && (
          <p id={`${id}-offline`} className="field-hint">
            {t('me.photo.offline')}
          </p>
        )}
        <p className="field-hint status-quiet" aria-live="polite">
          {/* Offline is said once, by the line above. */}
          {status && !(offline && status.key === MESSAGE.offline) && (
            <span key={status.n}>{t(status.key)}</span>
          )}
        </p>
      </div>
    </section>
  );
}
