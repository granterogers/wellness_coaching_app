import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/TextField';
import { CodeInput } from '@/ui/CodeInput';
import { UiGlyph, type UiGlyphName } from '@/ui/Glyph';
import { Brand } from '@/ui/Brand';
import { HeroOrbit } from '@/ui/HeroOrbit';
import {
  afterSignIn,
  CODE_LENGTH,
  emailFromHash,
  isPlausibleEmail,
  normaliseEmail,
  RESEND_COOLDOWN_S,
  resendRemaining,
} from '@/shared/join';
import { sendCode, verifyCode } from '@/adapters/auth';
import { takeEndedFlag } from '@/adapters/session-end';
import { takeDeletedFlag } from './me/deleteAccount';
import { detectPlatform } from './platform';

type Step = 'install' | 'email' | 'code';

/** Ticks once a second until `until` (a timestamp) has passed, then stops. */
function useNow(until: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // Before the first tick `now` may be older than the send; resendRemaining clamps that to the
    // full cooldown.
    if (until === null) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= until) clearInterval(id);
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [until]);
  return now;
}

export function Join() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // The coach signs in on a computer, and comes here from /coach: no install guide for them.
  const next = afterSignIn(location.search);
  // Straight after deleting an account on this device (Me): say it's done, before anything else.
  const [deleted] = useState(takeDeletedFlag);
  const [ended] = useState(takeEndedFlag);
  const [step, setStep] = useState<Step>(() =>
    !deleted && !ended && next === '/today' && detectPlatform() === 'ios-browser' ? 'install' : 'email',
  );
  const [email, setEmail] = useState(() => emailFromHash(location.hash) ?? '');
  const [emailError, setEmailError] = useState<string>();
  // Not an error in the address, so it never marks the field invalid.
  const [emailNotice, setEmailNotice] = useState<string>();
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string>();
  // Offline on the code step: not a fault in the code, so it never marks the code invalid.
  const [codeNotice, setCodeNotice] = useState<string>();
  const [sending, setSending] = useState(false);
  // Set at once, before React re-renders: a second submit in the same moment (the drawn page's held
  // Send replayed while hydration already handled one) must not ask for a second code.
  const sendingRef = useRef(false);
  const [verifying, setVerifying] = useState(false);
  const busy = sending || verifying;
  const [sentAt, setSentAt] = useState<number | null>(null);
  // The address the last code went to, so going back and resubmitting it doesn't send another.
  const [sentFor, setSentFor] = useState<string | null>(null);
  // Bumped on every resend: moves focus back to the code.
  const [resends, setResends] = useState(0);
  // "New code sent." shows (and is announced) after a resend until the code changes, an error
  // appears, the email step opens or the countdown ends.
  const [resent, setResent] = useState(false);
  const now = useNow(sentAt === null ? null : sentAt + RESEND_COOLDOWN_S * 1000);
  const remaining = sentAt === null ? 0 : resendRemaining(sentAt, now);
  const verifyingRef = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const focusEmailNext = useRef(false);

  function goToEmail() {
    setResent(false);
    // Messages about the last try don't carry over to a later visit to the code step.
    setCodeError(undefined);
    setCodeNotice(undefined);
    focusEmailNext.current = true;
    setStep('email');
  }

  // Leaving a step removes the button that had focus; put focus on the email field instead.
  useEffect(() => {
    if (step === 'email' && focusEmailNext.current) {
      focusEmailNext.current = false;
      emailRef.current?.focus();
    }
  }, [step]);

  // The code boxes set digits in Plex Mono, which nothing earlier on /join uses: fetch it while the
  // email is typed, so the first digit doesn't arrive in the fallback face and then swap.
  useEffect(() => {
    if (step !== 'email' || !('fonts' in document)) return;
    document.fonts.load('400 1em "IBM Plex Mono"', '0123456789').catch(() => undefined);
  }, [step]);

  // Focus the email field once its error has rendered, so the alert and the field are read together.
  useEffect(() => {
    if (emailError || emailNotice) emailRef.current?.focus();
  }, [emailError, emailNotice]);

  // The invite email rides in the fragment; once read, take it out of the address bar and history.
  useEffect(() => {
    if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
  }, []);

  async function requestCode({ resend }: { resend: boolean }) {
    const address = normaliseEmail(email);
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    // Empty the live regions first, so a second "New code sent." or offline message is a change and
    // gets announced; and an earlier "code didn't work" never hides what this resend reports.
    setResent(false);
    if (resend) {
      setCodeError(undefined);
      setCodeNotice(undefined);
    }
    // Same outcome whatever the server says, so nobody can find out who is a client (brief §5);
    // only a request that never left the device is reported, and nothing is pretended sent.
    const result = await sendCode(address);
    sendingRef.current = false;
    setSending(false);
    if (result === 'offline') {
      if (resend) setCodeNotice(t('join.offline'));
      else setEmailNotice(t('join.offline'));
      return;
    }
    setSentAt(Date.now());
    setSentFor(address);
    setCode('');
    setCodeError(undefined);
    setCodeNotice(undefined);
    if (resend) {
      setResends((n) => n + 1);
      setTimeout(() => {
        setResent(true);
      }, 0);
    }
    setStep('code');
  }

  function onEmailSubmit(e: SyntheticEvent) {
    e.preventDefault();
    if (!isPlausibleEmail(email)) {
      setEmailError(t(normaliseEmail(email) === '' ? 'join.emailMissing' : 'join.emailInvalid'));
      return;
    }
    setEmailError(undefined);
    setEmailNotice(undefined);
    // The same address inside the cooldown: the code already sent is still the one to use.
    if (normaliseEmail(email) === sentFor && remaining > 0) {
      setStep('code');
      return;
    }
    setResends(0);
    void requestCode({ resend: false });
  }

  async function submitCode(value: string) {
    if (verifyingRef.current || sending) return;
    if (value.length < CODE_LENGTH) {
      setResent(false);
      setCodeError(t('join.codeIncomplete'));
      return;
    }
    verifyingRef.current = true;
    setVerifying(true);
    setCodeError(undefined);
    setCodeNotice(undefined);
    const result = await verifyCode(normaliseEmail(email), value).catch(() => 'invalid' as const);
    verifyingRef.current = false;
    setVerifying(false);
    if (result === 'ok') {
      void navigate(next, { replace: true });
    } else {
      // Offline isn't a hint about who is a client, so it gets its own, more useful message, and
      // it says nothing about the code, so the code stays as typed and is not marked invalid.
      setResent(false);
      if (result === 'offline') setCodeNotice(t('join.offline'));
      else setCodeError(t('join.codeInvalid'));
    }
  }

  return (
    <main className="screen join">
      <HeroOrbit />
      <Brand />
      {step === 'install' && (
        <section className="join-step" aria-labelledby="join-install-title">
          <h1 id="join-install-title" className="text-title font-display">
            {t('join.installTitle')}
          </h1>
          <p className="text-muted">{t('join.installWhy')}</p>
          <ol className="join-steps">
            {(
              [
                ['share', 'join.installStep1'],
                ['add', 'join.installStep2'],
                ['home', 'join.installStep3'],
              ] as const satisfies readonly (readonly [UiGlyphName, string])[]
            ).map(([glyph, key]) => (
              <li key={key} className="join-steps-item">
                <UiGlyph name={glyph} className="join-steps-glyph" />
                <span>{t(key)}</span>
              </li>
            ))}
          </ol>
          <Button variant="quiet" onClick={goToEmail}>
            {t('join.installSkip')}
          </Button>
        </section>
      )}

      {step === 'email' && (
        <form className="join-step" aria-labelledby="join-email-title" onSubmit={onEmailSubmit} noValidate>
          <h1 id="join-email-title" className="text-title font-display">
            {t('join.title')}
          </h1>
          {deleted && (
            <p id="join-deleted" className="text-muted" role="status">
              {t('join.deleted')}
            </p>
          )}
          {ended && !deleted && (
            <p id="join-ended" className="text-muted" role="status">
              {t('join.ended')}
            </p>
          )}
          <p>{t('join.emailTitle')}</p>
          <TextField
            ref={emailRef}
            aria-describedby={
              [
                deleted && 'join-deleted',
                ended && !deleted && 'join-ended',
                emailNotice && 'join-email-notice',
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
            label={t('join.emailLabel')}
            hint={t('join.emailHint')}
            error={emailError}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="send"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setEmailError(undefined);
              setEmailNotice(undefined);
            }}
          />
          <Button type="submit" loading={sending}>
            {t('join.send')}
          </Button>
          {emailNotice && (
            <p id="join-email-notice" className="join-notice" role="alert">
              {emailNotice}
            </p>
          )}
        </form>
      )}

      {step === 'code' && (
        <form
          className="join-step"
          aria-labelledby="join-code-title"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submitCode(code);
          }}
        >
          <h1 id="join-code-title" className="text-title font-display">
            {t('join.codeTitle')}
          </h1>
          <p>
            <Trans
              i18nKey="join.sentTo"
              values={{ email: normaliseEmail(email) }}
              components={{ email: <span className="join-email" /> }}
            />
          </p>
          <CodeInput
            label={t('join.codeLabel')}
            value={code}
            onChange={(c) => {
              setCode(c);
              setCodeError(undefined);
              setCodeNotice(undefined);
              setResent(false);
            }}
            onComplete={(c) => void submitCode(c)}
            error={codeError}
            notice={codeNotice}
            hint={t('join.sent')}
            busy={verifying}
            focusOnMount
            focusKey={resends}
          />
          <Button type="submit" loading={verifying} disabled={sending}>
            {t('join.verify')}
          </Button>
          <div className="join-actions">
            {/* Always in the page, so the message is announced when it arrives. The countdown sits
                outside it: a live region that ticks every second would be read out every second. */}
            <p role="status" className="join-status">
              {resent && remaining > 0 ? t('join.resent') : ''}
            </p>
            {remaining > 0 ? (
              <p className="join-countdown">
                {t(resent ? 'join.anotherIn' : 'join.resendIn', { s: remaining })}
              </p>
            ) : (
              <Button
                variant="quiet"
                loading={sending}
                disabled={verifying}
                onClick={() => void requestCode({ resend: true })}
              >
                {t('join.resend')}
              </Button>
            )}
            <Button variant="quiet" disabled={busy} onClick={goToEmail}>
              {t('join.changeEmail')}
            </Button>
          </div>
        </form>
      )}
    </main>
  );
}
