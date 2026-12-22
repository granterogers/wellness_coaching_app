import './i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import { Button } from '@/ui/Button';
import { Skeleton } from '@/ui/States';
import { newFeedLink, turnOffFeed, useCalendarFeed, webcalUrl } from './data';

/**
 * The client's calendar feed (brief §11): their sessions in their own calendar app. Turning it on
 * shows the link once (only its hash is kept); later visits can get a new link or turn it off, each
 * asked again first, as either stops a calendar that may already use the link.
 */
export function CalendarFeed() {
  const { t, i18n } = useTranslation();
  const id = useId();
  const query = useCalendarFeed();
  // The link just made: shown until the client leaves the screen, never again.
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<'link' | 'off' | null>(null);
  const [confirm, setConfirm] = useState<'link' | 'off' | null>(null);
  const [status, setStatus] = useState<{ text: string; n: number } | null>(null);
  const say = (text: string) => {
    setStatus((s) => ({ text, n: (s?.n ?? 0) + 1 }));
  };
  const field = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);

  // A new link's field appears where the button was: move there once it's on screen, so focus
  // isn't lost.
  useEffect(() => {
    if (url) field.current?.focus();
  }, [url]);
  // Asked again: focus on "Keep it", so a second tap never confirms by accident.
  useEffect(() => {
    if (confirm) confirmButton.current?.focus();
  }, [confirm]);

  const link = async () => {
    setBusy('link');
    const result = await newFeedLink();
    setBusy(null);
    setConfirm(null);
    if (result.ok) {
      setUrl(result.url);
      setStatus(null);
    } else say(t('calendar.failed'));
  };
  const off = async () => {
    setBusy('off');
    const result = await turnOffFeed();
    setBusy(null);
    setConfirm(null);
    if (result.ok) {
      setUrl(null);
      say(t('calendar.turnedOff'));
      heading.current?.focus();
    } else say(t('calendar.failed'));
  };
  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      say(t('calendar.copied'));
    } catch {
      field.current?.select();
      say(t('calendar.copyFailed'));
    }
  };

  /** The asked-again step for turning off or a new link, in place of the buttons. */
  const asking = confirm && (
    <div className="me-confirm">
      <p>{t(confirm === 'off' ? 'calendar.confirmOff' : 'calendar.confirmNew')}</p>
      <Button
        variant="secondary"
        loading={busy !== null}
        onClick={() => void (confirm === 'off' ? off() : link())}
      >
        {t(confirm === 'off' ? 'calendar.turnOff' : 'calendar.newLink')}
      </Button>
      <Button
        ref={confirmButton}
        variant="quiet"
        disabled={busy !== null}
        onClick={() => {
          setConfirm(null);
          heading.current?.focus();
        }}
      >
        {t('calendar.keep')}
      </Button>
    </div>
  );

  const since = query.data?.since ?? null;
  let body;
  if (query.data === undefined) {
    // Offline on a first visit, the read waits for the connection: say so, calmly.
    body =
      query.fetchStatus === 'paused' ? (
        <p className="sheet-body">{t('calendar.offline')}</p>
      ) : query.isError ? (
        <div className="me-row">
          <p className="sheet-body">{t('calendar.errorBody')}</p>
          <Button variant="secondary" onClick={() => void query.refetch()}>
            {t('calendar.retry')}
          </Button>
        </div>
      ) : (
        <Skeleton lines={1} label={t('ui.loading')} />
      );
  } else if (url) {
    body = (
      <div className="me-row">
        <label htmlFor={`${id}-link`} className="field-label">
          {t('calendar.linkLabel')}
        </label>
        <textarea
          ref={field}
          id={`${id}-link`}
          className="field-input calendar-link"
          readOnly
          rows={5}
          value={url}
          aria-describedby={`${id}-hint`}
        />
        <p id={`${id}-hint`} className="field-hint">
          {t('calendar.linkHint')}
        </p>
        <div className="me-confirm">
          <a className="btn btn-primary" href={webcalUrl(url)}>
            {t('calendar.open')}
          </a>
          <Button variant="secondary" onClick={() => void copy()}>
            {t('calendar.copy')}
          </Button>
        </div>
        {asking || (
          <Button
            variant="quiet"
            className="calendar-quiet"
            onClick={() => {
              setConfirm('off');
            }}
          >
            {t('calendar.turnOff')}
          </Button>
        )}
      </div>
    );
  } else if (since) {
    body = (
      <div className="me-row">
        <p className="sheet-body">
          {t('calendar.on', {
            day: new Intl.DateTimeFormat(formatLocale(i18n.language), { dateStyle: 'long' }).format(
              new Date(since),
            ),
          })}
        </p>
        {asking || (
          <div className="me-confirm">
            <Button
              variant="secondary"
              onClick={() => {
                setConfirm('link');
              }}
            >
              {t('calendar.newLink')}
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                setConfirm('off');
              }}
            >
              {t('calendar.turnOff')}
            </Button>
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <div className="me-row">
        <p className="sheet-body">{t('calendar.off')}</p>
        <Button variant="secondary" loading={busy === 'link'} onClick={() => void link()}>
          {t('calendar.turnOn')}
        </Button>
      </div>
    );
  }

  return (
    <section className="me-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="font-display text-prompt">
        {t('calendar.title')}
      </h2>
      {body}
      <p className="field-hint calendar-status" role="status">
        {status && <span key={status.n}>{status.text}</span>}
      </p>
    </section>
  );
}

export default CalendarFeed;
