import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { isPlausibleEmail, normaliseCode, normaliseEmail } from '@/shared/join';
import { Button } from '@/ui/Button';
import { EmptyState, ErrorState, OfflineBadge, Skeleton } from '@/ui/States';
import { TextField } from '@/ui/TextField';
import {
  askForCode,
  confirmCode,
  saveMessageAlerts,
  saveSwitches,
  sendTestEmail,
  useEmailSettings,
  type Confirmed,
  type EmailSettings,
  type Saved,
  type Sent,
} from './data';

/**
 * Notifications (DECISIONS 2026-12-29): the coach's email updates. Where they go (an address
 * confirmed with a code, their sign-in address one tap away), which are on (a daily summary at a time of their
 * choosing, a client's first sign-in, a client's finished setup), and a test email. Desktop-first,
 * one column, read down the page.
 */
export function Notifications() {
  const { t } = useTranslation();
  const settings = useEmailSettings();
  const heading = useRef<HTMLHeadingElement>(null);
  const retried = useRef(false);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (retried.current && settings.isSuccess) {
      retried.current = false;
      heading.current?.focus();
    }
  }, [settings.isSuccess]);

  let body;
  if (settings.isPending)
    body =
      settings.fetchStatus === 'paused' ? (
        <EmptyState
          title={t('coach.notifications.offlineTitle')}
          body={t('coach.notifications.offlineBody')}
        />
      ) : (
        <Skeleton lines={4} label={t('coach.notifications.loading')} />
      );
  else if (settings.isError && settings.data === undefined)
    body = (
      <ErrorState
        title={t('coach.notifications.errorTitle')}
        body={t('coach.notifications.errorBody')}
        retryLabel={t('coach.retry')}
        onRetry={() => {
          retried.current = true;
          void settings.refetch();
        }}
      />
    );
  else
    body = (
      <>
        {settings.fetchStatus === 'paused' && <OfflineBadge label={t('coach.notifications.offlineTitle')} />}
        <Address settings={settings.data} />
        <Switches settings={settings.data} />
        <TestEmail address={settings.data.address} />
        <p className="client-sub">{t('coach.notifications.privacy')}</p>
      </>
    );

  return (
    <main className="coach-main notify">
      <header className="notify-head">
        <h1 ref={heading} tabIndex={-1} className="font-display text-title">
          {t('coach.notifications.title')}
        </h1>
        {settings.data && (
          <p className="client-sub">
            {t('coach.notifications.intro', { zone: settings.data.timezone.replaceAll('_', ' ') })}
          </p>
        )}
      </header>
      {body}
    </main>
  );
}

/** The words for an answer that isn't the hoped-for one, shared by every part of the page. */
function problemKey(
  outcome: Exclude<Saved, 'saved'> | Exclude<Sent, 'sent' | 'confirmed'> | Confirmed,
): string {
  switch (outcome) {
    case 'signed-out':
      return 'coach.notifications.signedOut';
    case 'offline':
      return 'coach.notifications.offline';
    case 'invalid':
      return 'coach.notifications.invalidAddress';
    case 'too_many':
      return 'coach.notifications.tooManyCodes';
    case 'not_sent':
      return 'coach.notifications.notSent';
    case 'wrong':
      return 'coach.notifications.wrongCode';
    case 'expired':
      return 'coach.notifications.expiredCode';
    case 'none':
      return 'coach.notifications.noCode';
    default:
      return 'coach.notifications.failed';
  }
}

type Answer = { tone: 'status' | 'alert'; text: string } | null;

function Address({ settings }: { settings: EmailSettings }) {
  const { t } = useTranslation();
  const id = useId();
  const [address, setAddress] = useState('');
  const [addressError, setAddressError] = useState<string>();
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string>();
  const [busy, setBusy] = useState<'signin' | 'code' | 'confirm' | null>(null);
  const [said, setSaid] = useState<Answer>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  // Where focus goes when the control that had it goes away (the code form once its code is confirmed
  // or ended): the section's heading, which stays.
  const headingRef = useRef<HTMLHeadingElement>(null);
  // A code is waiting while the server says so (it leaves out one that has expired; one that expires
  // while the page is open is refused when typed, and says so).
  const waiting = settings.pendingAddress !== null && settings.codeExpiresAt !== null;
  // Once a code is sent, its field takes the focus when it shows, or when a new code (a new expiry)
  // replaces one already waiting.
  const focusCode = useRef(false);
  useEffect(() => {
    if (waiting && focusCode.current) {
      focusCode.current = false;
      codeRef.current?.focus();
    }
  }, [waiting, settings.codeExpiresAt]);

  // The sign-in address needs a code like any other (DECISIONS 2026-12-29, follow-ups): the button
  // fills it in and sends one.
  function pickSignIn() {
    setAddress(settings.signInAddress);
    void send(settings.signInAddress, 'signin');
  }

  function sendCode(e: SyntheticEvent) {
    e.preventDefault();
    const entered = normaliseEmail(address);
    if (!isPlausibleEmail(entered)) {
      setAddressError(t('coach.notifications.invalidAddress'));
      addressRef.current?.focus();
      return;
    }
    void send(entered, 'code');
  }

  async function send(entered: string, from: 'signin' | 'code') {
    setAddressError(undefined);
    setBusy(from);
    setSaid(null);
    const r = await askForCode(entered);
    setBusy(null);
    if (r === 'sent') {
      setAddress('');
      setCode('');
      setCodeError(undefined);
      // The code field takes the focus, and its hint says where the code went: no second line.
      focusCode.current = true;
    } else if (r === 'confirmed') {
      setAddress('');
      setSaid({ tone: 'status', text: t('coach.notifications.confirmed', { address: entered }) });
    } else if (r === 'invalid') {
      setAddressError(t('coach.notifications.invalidAddress'));
      addressRef.current?.focus();
    } else setSaid({ tone: 'alert', text: t(problemKey(r)) });
  }

  async function confirm(e: SyntheticEvent) {
    e.preventDefault();
    const typed = normaliseCode(code);
    if (typed.length !== 6) {
      setCodeError(t('coach.notifications.wrongCode'));
      codeRef.current?.focus();
      return;
    }
    const pending = settings.pendingAddress;
    setBusy('confirm');
    setSaid(null);
    const r = await confirmCode(typed);
    setBusy(null);
    if (r === 'confirmed') {
      setCode('');
      setCodeError(undefined);
      headingRef.current?.focus();
      setSaid({ tone: 'status', text: t('coach.notifications.confirmed', { address: pending ?? '' }) });
    } else if (r === 'wrong') {
      setCodeError(t(problemKey(r)));
      codeRef.current?.select();
    } else {
      setCodeError(undefined);
      // The code has ended (too many tries, expired, none waiting): its form goes.
      if (r === 'too_many' || r === 'expired' || r === 'none') headingRef.current?.focus();
      setSaid({
        tone: 'alert',
        text: t(r === 'too_many' ? 'coach.notifications.tooManyTries' : problemKey(r)),
      });
    }
  }

  return (
    <section className="notify-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1} className="notify-title">
        {t('coach.notifications.addressTitle')}
      </h2>
      <p className="notify-current">
        {settings.address
          ? t('coach.notifications.sendingTo', { address: settings.address })
          : t('coach.notifications.noAddress')}
      </p>
      {settings.address !== settings.signInAddress && (
        <Button
          variant="secondary"
          className="notify-signin"
          loading={busy === 'signin'}
          disabled={busy !== null}
          onClick={pickSignIn}
        >
          {t('coach.notifications.useSignIn', { address: settings.signInAddress })}
        </Button>
      )}
      <form className="notify-row" noValidate onSubmit={sendCode}>
        <TextField
          ref={addressRef}
          label={t('coach.notifications.otherAddress')}
          hint={t('coach.notifications.otherHint')}
          error={addressError}
          type="email"
          inputMode="email"
          autoComplete="email"
          spellCheck={false}
          maxLength={254}
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
          }}
        />
        <Button type="submit" variant="secondary" loading={busy === 'code'} disabled={busy !== null}>
          {t('coach.notifications.sendCode')}
        </Button>
      </form>
      {waiting && (
        <form className="notify-row" noValidate onSubmit={(e) => void confirm(e)}>
          <TextField
            ref={codeRef}
            label={t('coach.notifications.codeLabel')}
            hint={t('coach.notifications.codeSent', { address: settings.pendingAddress })}
            error={codeError}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={7}
            className="notify-code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
            }}
          />
          <Button type="submit" variant="secondary" loading={busy === 'confirm'} disabled={busy !== null}>
            {t('coach.notifications.confirm')}
          </Button>
        </form>
      )}
      <Said said={said} />
    </section>
  );
}

function Switches({ settings }: { settings: EmailSettings }) {
  const { t } = useTranslation();
  const id = useId();
  const [daily, setDaily] = useState(settings.dailyDigest);
  const [time, setTime] = useState(settings.digestTime);
  const [firstSignin, setFirstSignin] = useState(settings.onFirstSignin);
  const [setupDone, setSetupDone] = useState(settings.onSetupDone);
  const [onMessage, setOnMessage] = useState(settings.onMessage ?? false);
  const timeRef = useRef<HTMLInputElement>(null);
  // The switches follow the server (a refetch, another tab's save) unless the coach has changed them
  // here and not saved yet. Adjusted while rendering, so a save's own refetch keeps its "Saved." line.
  const server = [
    settings.dailyDigest,
    settings.digestTime,
    settings.onFirstSignin,
    settings.onSetupDone,
    settings.onMessage ?? false,
  ] as const;
  const serverKey = server.join('|');
  const [seen, setSeen] = useState(serverKey);
  if (seen !== serverKey) {
    setSeen(serverKey);
    if ([daily, time, firstSignin, setupDone, onMessage].join('|') === seen) {
      setDaily(server[0]);
      setTime(server[1]);
      setFirstSignin(server[2]);
      setSetupDone(server[3]);
      setOnMessage(server[4]);
    }
  }
  const [timeError, setTimeError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState<Answer>(null);
  const zone = settings.timezone.replaceAll('_', ' ');

  async function save(e: SyntheticEvent) {
    e.preventDefault();
    const timeOk = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
    // The time matters only with the summary on; off, an empty field keeps the time saved before.
    if (daily && !timeOk) {
      setTimeError(t('coach.notifications.timeNeeded'));
      timeRef.current?.focus();
      return;
    }
    setTimeError(undefined);
    setSaving(true);
    setSaid(null);
    let r = await saveSwitches({
      dailyDigest: daily,
      digestTime: timeOk ? time : settings.digestTime,
      onFirstSignin: firstSignin,
      onSetupDone: setupDone,
    });
    // The message alert has its own switch on the server, saved only when it changed.
    if (r === 'saved' && onMessage !== (settings.onMessage ?? false)) r = await saveMessageAlerts(onMessage);
    setSaving(false);
    if (r === 'saved') {
      const anyOn = daily || firstSignin || setupDone || onMessage;
      setSaid({
        tone: 'status',
        text: t(
          anyOn && !settings.address ? 'coach.notifications.needsAddress' : 'coach.notifications.saved',
        ),
      });
    } else setSaid({ tone: 'alert', text: t(problemKey(r)) });
  }

  return (
    <section className="notify-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="notify-title">
        {t('coach.notifications.whatTitle')}
      </h2>
      <form className="notify-switches" noValidate onSubmit={(e) => void save(e)}>
        <label className="me-switch">
          <input
            type="checkbox"
            checked={daily}
            aria-describedby={`${id}-daily`}
            onChange={(e) => {
              setDaily(e.target.checked);
              setSaid(null);
            }}
          />
          <span>{t('coach.notifications.daily')}</span>
        </label>
        <p id={`${id}-daily`} className="field-hint notify-indent">
          {t('coach.notifications.dailyHint')}
        </p>
        <div className="notify-indent notify-time">
          <TextField
            ref={timeRef}
            label={t('coach.notifications.time')}
            hint={t('coach.notifications.timeHint', { zone })}
            error={timeError}
            type="time"
            step={900}
            required
            disabled={!daily}
            value={time}
            onChange={(e) => {
              setTime(e.target.value);
              setSaid(null);
            }}
          />
        </div>
        <label className="me-switch">
          <input
            type="checkbox"
            checked={firstSignin}
            onChange={(e) => {
              setFirstSignin(e.target.checked);
              setSaid(null);
            }}
          />
          <span>{t('coach.notifications.firstSignin')}</span>
        </label>
        <label className="me-switch">
          <input
            type="checkbox"
            checked={setupDone}
            aria-describedby={`${id}-alerts`}
            onChange={(e) => {
              setSetupDone(e.target.checked);
              setSaid(null);
            }}
          />
          <span>{t('coach.notifications.setupDone')}</span>
        </label>
        <label className="me-switch">
          <input
            type="checkbox"
            checked={onMessage}
            aria-describedby={`${id}-message ${id}-alerts`}
            onChange={(e) => {
              setOnMessage(e.target.checked);
              setSaid(null);
            }}
          />
          <span>{t('coach.notifications.onMessage')}</span>
        </label>
        <p id={`${id}-message`} className="field-hint notify-indent">
          {t('coach.notifications.onMessageHint')}
        </p>
        <p id={`${id}-alerts`} className="field-hint">
          {t('coach.notifications.alertsHint')}
        </p>
        <div className="notify-foot">
          <Button type="submit" loading={saving}>
            {t('coach.notifications.save')}
          </Button>
          <Said said={said} />
        </div>
      </form>
    </section>
  );
}

function TestEmail({ address }: { address: string | null }) {
  const { t } = useTranslation();
  const id = useId();
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<Answer>(null);

  async function send() {
    setSending(true);
    setSaid(null);
    const r = await sendTestEmail();
    setSending(false);
    if (r === 'sent') setSaid({ tone: 'status', text: t('coach.notifications.testSent') });
    else
      setSaid({
        tone: 'alert',
        text: t(
          r === 'too_many'
            ? 'coach.notifications.tooManyTests'
            : r === 'no_address'
              ? 'coach.notifications.testNoAddress'
              : problemKey(r),
        ),
      });
  }

  return (
    <section className="notify-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="notify-title">
        {t('coach.notifications.testTitle')}
      </h2>
      <p className="client-sub">
        {address ? t('coach.notifications.testBody', { address }) : t('coach.notifications.testNoAddress')}
      </p>
      <div className="notify-foot">
        <Button variant="secondary" loading={sending} disabled={address === null} onClick={() => void send()}>
          {t('coach.notifications.test')}
        </Button>
        <Said said={said} />
      </div>
    </section>
  );
}

/** The answer to the last action: good news is a status (polite), anything to act on an alert. Both
 * regions stay in the page, so whichever is written is announced. */
function Said({ said }: { said: Answer }) {
  return (
    <>
      <p className="notify-said" role="status">
        {said?.tone === 'status' ? said.text : ''}
      </p>
      <p className="notify-said notify-alert" role="alert">
        {said?.tone === 'alert' ? said.text : ''}
      </p>
    </>
  );
}
