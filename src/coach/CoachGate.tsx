import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import { hasLocalSession, signOut } from '@/adapters/auth';
import { Loading } from '@/app/Loading';
import { Brand } from '@/ui/Brand';
import { Button } from '@/ui/Button';
import { CodeInput } from '@/ui/CodeInput';
import { ErrorState } from '@/ui/States';
import { CODE_LENGTH } from '@/shared/join';
import { coachAccess, confirmCode, groupSecret, startEnrolment, type CoachAccess } from './mfa';

/**
 * Runs `load` once enabled, and again on every retry. Until the current attempt answers, the
 * value is null, so a retry shows the loading state rather than the old answer.
 */
function useAttempt<T>(load: () => Promise<T>, enabled = true): [T | null, () => void] {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; value: T } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void load().then((value) => {
      if (live) setResult({ attempt, value });
    });
    return () => {
      live = false;
    };
  }, [load, enabled, attempt]);
  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);
  return [result?.attempt === attempt ? result.value : null, retry];
}

/** Where sign-out sends the coach: the email step, then back here. */
export function toCoachSignIn(path: string) {
  location.replace(`${path}?next=coach`);
}

/**
 * Nothing in the coach area renders until the coach is signed in and at AAL2 (brief §5, §10).
 * Sign-in itself is the same email code as everyone's, at /join?next=coach; this gate then asks
 * for the authenticator code, or sets the authenticator up the first time. The server enforces
 * the same rule in every coach policy, so this is the way in, not the lock.
 */
export function CoachGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const signedIn = hasLocalSession();
  const [checked, check] = useAttempt(coachAccess, signedIn);
  // A correct authenticator code raises this session to AAL2; no need to ask the server again.
  const [verified, setVerified] = useState(false);
  const access: CoachAccess | null = verified ? { kind: 'ready' } : checked;
  const lapsed = signedIn && access?.kind === 'signed-out';

  // The server no longer accepts the stored session: clear it (and this device's queued data, as
  // any sign-out does), or /join would send the stale session straight back here.
  useEffect(() => {
    if (lapsed) void signOut(toCoachSignIn);
  }, [lapsed]);

  if (!signedIn) return <Navigate to="/join?next=coach" replace />;
  if (access === null || lapsed) return <Loading />;
  if (access.kind === 'ready') return children;

  const ready = () => {
    setVerified(true);
  };

  return (
    <main className="screen join">
      <Brand />
      {access.kind === 'not-coach' && (
        <section className="join-step" aria-labelledby="coach-gate-title">
          <h1 id="coach-gate-title" className="text-title font-display">
            {t('coach.notCoachTitle')}
          </h1>
          <p>{t('coach.notCoachBody')}</p>
          <Link className="btn btn-primary" to="/today" replace>
            <span>{t('coach.goToday')}</span>
          </Link>
        </section>
      )}
      {access.kind === 'enrol' && <Enrol onDone={ready} />}
      {access.kind === 'challenge' && (
        <TotpForm
          factorId={access.factorId}
          title={t('coach.challengeTitle')}
          intro={<p>{t('coach.challengeHint')}</p>}
          submitLabel={t('coach.verify')}
          onDone={ready}
        />
      )}
      {(access.kind === 'offline' || access.kind === 'error') && (
        <ErrorState
          heading
          title={t('coach.errorTitle')}
          body={t(access.kind === 'offline' ? 'coach.offline' : 'coach.errorBody')}
          retryLabel={t('coach.retry')}
          onRetry={check}
        />
      )}
    </main>
  );
}

function Enrol({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const [enrolment, start] = useAttempt(startEnrolment);

  if (enrolment === null) return <Loading />;
  if (enrolment === 'offline' || enrolment === 'error') {
    return (
      <ErrorState
        heading
        title={t('coach.errorTitle')}
        body={t(enrolment === 'offline' ? 'coach.offline' : 'coach.errorBody')}
        retryLabel={t('coach.retry')}
        onRetry={start}
      />
    );
  }

  return (
    <TotpForm
      className="coach-enrol"
      factorId={enrolment.factorId}
      title={t('coach.enrolTitle')}
      intro={
        <>
          <p className="coach-why text-muted">{t('coach.enrolWhy')}</p>
          <ol className="coach-steps">
            <li>{t('coach.enrolStep1')}</li>
            <li>{t('coach.enrolStep2')}</li>
            <li>{t('coach.enrolStep3')}</li>
          </ol>
          <div className="coach-scan">
            <img className="coach-qr" src={enrolment.qr} alt={t('coach.qrAlt')} />
            <dl className="coach-secret">
              <dt className="field-label">{t('coach.secretLabel')}</dt>
              <dd>
                <code className="coach-secret-value">{groupSecret(enrolment.secret)}</code>
              </dd>
            </dl>
          </div>
        </>
      }
      submitLabel={t('coach.confirm')}
      onDone={onDone}
    />
  );
}

const CODE_MESSAGES = {
  invalid: 'coach.codeInvalid',
  limited: 'coach.limited',
  offline: 'coach.offline',
  error: 'coach.codeError',
} as const;

function TotpForm({
  className,
  factorId,
  title,
  intro,
  submitLabel,
  onDone,
}: {
  className?: string;
  factorId: string;
  title: string;
  intro: ReactNode;
  submitLabel: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [verifying, setVerifying] = useState(false);
  const busy = useRef(false);

  async function submit(value: string) {
    if (busy.current) return;
    if (value.length < CODE_LENGTH) {
      setError(t('coach.codeIncomplete'));
      return;
    }
    busy.current = true;
    setVerifying(true);
    setError(undefined);
    const result = await confirmCode(factorId, value);
    busy.current = false;
    setVerifying(false);
    if (result === 'ok') {
      onDone();
      return;
    }
    if (result === 'signed-out') {
      void signOut(toCoachSignIn);
      return;
    }
    setError(t(CODE_MESSAGES[result]));
  }

  return (
    <form
      className={className ? `join-step ${className}` : 'join-step'}
      aria-labelledby="coach-gate-title"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit(code);
      }}
    >
      <h1 id="coach-gate-title" className="text-title font-display">
        {title}
      </h1>
      {intro}
      <CodeInput
        label={t('coach.codeLabel')}
        value={code}
        onChange={(c) => {
          setCode(c);
          setError(undefined);
        }}
        onComplete={(c) => void submit(c)}
        error={error}
        busy={verifying}
        focusOnMount
      />
      <Button type="submit" loading={verifying}>
        {submitLabel}
      </Button>
    </form>
  );
}
