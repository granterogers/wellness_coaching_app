import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import { localUserId } from '@/adapters/auth';
import { Loading } from '@/app/Loading';
import { clientKey, queryClient } from '@/app/queryClient';
import type { Locale } from '@/i18n';
import { CONSENT_POLICY_VERSION } from '@/shared/consent';
import { nextStep, type OnboardingStep } from '@/shared/onboarding';
import { BrandMark } from '@/ui/Brand';
import { HeroOrbit } from '@/ui/HeroOrbit';
import { Button } from '@/ui/Button';
import { UiGlyph, type UiGlyphName } from '@/ui/Glyph';
import { Segmented } from '@/ui/Segmented';
import { ErrorState } from '@/ui/States';
import { TextField } from '@/ui/TextField';
import { turnOnPush } from '@/adapters/push';
import { usePreferences } from './ClientShell';
import { saveMe, setConsent, useMe, type MeData, type SaveResult } from './me/data';
import { onboardLater, saveScreening, screeningSaved, useOnboarding } from './onboarding/data';
import { useCoaching } from './coaching/data';
import { coachingClosed } from '@/shared/coaching';
import { detectPlatform, isStandalone } from './platform';
import { canOfferInstall, offerInstall, onInstallChange, wasInstalled } from './installPrompt';

/** How long "Added" shows before the walk-through carries on by itself. */
const ADDED_PAUSE_MS = 6000;

/** A save that didn't land: offline (or no answer), or refused. */
const SAVE_MESSAGE = { failed: 'welcome.saveFailed', refused: 'welcome.saveRefused' } as const;

/** Notifications can be asked for here (the installed app on iOS 16.4+, most other browsers). */
function canAskNotifications(): boolean {
  return 'Notification' in window && Notification.permission === 'default';
}

/**
 * Onboarding (brief §8): one question per screen, under two minutes, then Today. Shown once, after
 * the first sign-in; a client who closes the app part-way through starts again where it matters
 * (from the beginning before the consent, at the screening after it).
 */
/** How long onboarding waits to learn whether coaching is open. */
const COACHING_WAIT_MS = 2000;

export default function Welcome() {
  usePreferences();
  const start = useOnboarding();
  const coaching = useCoaching();
  // A slow answer holds onboarding only briefly, as the client shell does.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => {
      setWaited(true);
    }, COACHING_WAIT_MS);
    return () => {
      clearTimeout(id);
    };
  }, []);
  const me = useMe();
  const navigate = useNavigate();
  const [step, setStep] = useState<OnboardingStep | null>(null);
  // The consent chosen on the way through (the server's copy may not have reloaded yet).
  const [health, setHealth] = useState<boolean | null>(null);
  // Decided once: later answers (a declined consent) mustn't end the walk-through early.
  if (step === null && start !== 'loading' && start !== 'unknown' && start !== 'done') setStep(start);

  // Done: the device remembers once consent and the screening are both saved (useOnboarding).
  const finish = () => {
    // The installed app asks the browser to keep its saved data under storage pressure.
    if (isStandalone() && 'storage' in navigator && 'persist' in navigator.storage) {
      void navigator.storage.persist().catch(() => false);
    }
    void navigate('/today', { replace: true });
  };
  // "Not now": the app opens, and onboarding picks up again next time. Never a dead end.
  const later = () => {
    onboardLater();
    void navigate('/today', { replace: true });
  };
  // Installed from the step, this tab may now be the app's own window: it asks about reminders there.
  const afterInstall = () => {
    if (isStandalone() && canAskNotifications()) setStep('reminders');
    else finish();
  };
  const next = (from: OnboardingStep) => {
    let to = nextStep(from, { standalone: isStandalone() });
    if (to === 'reminders' && !canAskNotifications()) to = 'done';
    if (to === 'done') finish();
    else setStep(to);
  };

  // Coaching has ended or the invite was withdrawn: the farewell (in the client shell), never
  // onboarding, whose writes the database would refuse.
  if (coachingClosed(coaching)) return <Navigate to="/today" replace />;
  if (step === null) {
    if (coaching === 'loading' && !waited) return <Loading />;
    if (start === 'done') return <Navigate to="/today" replace />;
    if (start === 'unknown') {
      return (
        <CannotLoad
          onRetry={() => void queryClient.invalidateQueries({ queryKey: ['client', localUserId()] })}
        />
      );
    }
    return <Loading />;
  }
  if (!me.data) return <Loading />;

  return (
    <main className="screen welcome">
      {step === 'welcome' && (
        <Hello
          name={me.data.fullName}
          onNext={() => {
            next('welcome');
          }}
        />
      )}
      {step === 'you' && (
        <You
          data={me.data}
          onLater={later}
          onNext={() => {
            next('you');
          }}
        />
      )}
      {step === 'consent' && (
        <Consent
          onLater={later}
          onNext={(agreed) => {
            setHealth(agreed);
            next('consent');
          }}
        />
      )}
      {step === 'screening' && (
        <Screening
          onLater={later}
          asks={health ?? me.data.consents.some((c) => c.kind === 'health_data' && c.granted)}
          onNext={() => {
            next('screening');
          }}
        />
      )}
      {step === 'install' && <Install onNext={afterInstall} />}
      {step === 'reminders' && <Reminders onNext={finish} />}
    </main>
  );
}

function CannotLoad({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <main className="screen welcome">
      <ErrorState
        heading
        title={t('welcome.loadFailed')}
        body={t('welcome.loadFailedBody')}
        retryLabel={t('ui.retry')}
        onRetry={onRetry}
      />
    </main>
  );
}

/** One step: its heading takes focus as it opens, so a screen reader starts at the new question. */
function Step({ title, children, onSubmit }: { title: string; children: ReactNode; onSubmit: () => void }) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <form
      className="welcome-step"
      aria-labelledby={id}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      noValidate
    >
      <h1 id={id} ref={heading} tabIndex={-1} className="text-title font-display">
        {title}
      </h1>
      {children}
    </form>
  );
}

function Hello({ name, onNext }: { name: string; onNext: () => void }) {
  const { t } = useTranslation();
  return (
    <Step title={t('welcome.title', { name })} onSubmit={onNext}>
      {/* A slot for the coach's own photograph (brief §8); the mark stands in until then. */}
      <HeroOrbit>
        <div className="welcome-photo" role="img" aria-label={t('welcome.photo')}>
          <BrandMark className="welcome-photo-mark" />
        </div>
      </HeroOrbit>
      <p className="welcome-voice font-display text-prompt">{t('welcome.intro')}</p>
      <Button type="submit">{t('welcome.start')}</Button>
    </Step>
  );
}

/** What happened to the last save, and after one that didn't land, a way on without it. */
function Status({ result, onLater }: { result: Exclude<SaveResult, 'saved'> | null; onLater: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="field-hint" role="status">
        {result && t(SAVE_MESSAGE[result])}
      </p>
      {result && (
        <Button type="button" variant="quiet" onClick={onLater}>
          {t('welcome.later')}
        </Button>
      )}
    </>
  );
}

function You({ data, onNext, onLater }: { data: MeData; onNext: () => void; onLater: () => void }) {
  const { t } = useTranslation();
  const reminderId = useId();
  const [name, setName] = useState(data.fullName);
  // Kept as a key, so the message follows a switch of language made on this step.
  const [nameError, setNameError] = useState<'welcome.nameMissing'>();
  const nameField = useRef<HTMLInputElement>(null);
  // Focus goes to the field once its error has rendered, so both are read together.
  useEffect(() => {
    if (nameError) nameField.current?.focus();
  }, [nameError]);
  const [reminder, setReminder] = useState(data.reminderTime ?? '08:00');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'failed' | 'refused' | null>(null);
  const go = async () => {
    const fullName = name.trim();
    if (!fullName) {
      setNameError('welcome.nameMissing');
      return;
    }
    setNameError(undefined);
    const change = {
      ...(fullName !== data.fullName && { fullName }),
      ...((reminder || null) !== data.reminderTime && { reminderTime: reminder || null }),
    };
    if (Object.keys(change).length > 0) {
      setBusy(true);
      setResult(null);
      const outcome = await saveMe(change);
      setBusy(false);
      if (outcome !== 'saved') {
        setResult(outcome);
        return;
      }
    }
    onNext();
  };
  return (
    <Step title={t('welcome.youTitle')} onSubmit={() => void go()}>
      <TextField
        ref={nameField}
        label={t('welcome.name')}
        hint={t('welcome.nameHint')}
        error={nameError && t(nameError)}
        autoComplete="name"
        maxLength={120}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <div className="welcome-row">
        <span className="field-label" aria-hidden="true">
          {t('me.language')}
        </span>
        <Segmented<Locale>
          label={t('me.language')}
          value={data.locale}
          onChange={(locale) => void saveMe({ locale })}
          options={[
            { value: 'en', label: 'English' },
            { value: 'es', label: 'Español' },
          ]}
        />
      </div>
      <div className="welcome-row">
        <label htmlFor={reminderId} className="field-label">
          {t('me.reminderTime')}
        </label>
        <p className="field-hint" id={`${reminderId}-hint`}>
          {t('welcome.reminderHint')}
        </p>
        <input
          id={reminderId}
          type="time"
          step={900}
          className="field-input"
          aria-describedby={`${reminderId}-hint`}
          value={reminder}
          onChange={(e) => {
            setReminder(e.target.value);
          }}
        />
      </div>
      <Button type="submit" loading={busy}>
        {t('welcome.continue')}
      </Button>
      <Status result={result} onLater={onLater} />
    </Step>
  );
}

function Consent({ onNext, onLater }: { onNext: (agreed: boolean) => void; onLater: () => void }) {
  const { t } = useTranslation();
  const [health, setHealth] = useState(false);
  const [voice, setVoice] = useState(false);
  // What has landed already, so trying again after a failure never records a choice twice.
  const saved = useRef<{ health?: boolean; voice?: boolean }>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'failed' | 'refused' | null>(null);
  const go = async () => {
    setBusy(true);
    setResult(null);
    const steps: (readonly [
      kind: 'health_data' | 'voice_notes',
      field: 'health' | 'voice',
      value: boolean,
    ])[] = [
      ['health_data', 'health', health],
      // Voice notes only when agreed (never answered reads as "not given" in Me).
      ...(health && voice ? [['voice_notes', 'voice', true] as const] : []),
    ];
    for (const [kind, field, value] of steps) {
      if (saved.current[field] === value) continue;
      // An earlier try that got no answer may have landed: the reload since then shows it.
      const current = queryClient
        .getQueryData<MeData>(clientKey('me'))
        ?.consents.find((c) => c.kind === kind);
      const outcome =
        current?.granted === value && current.policy_version === CONSENT_POLICY_VERSION
          ? 'saved'
          : await setConsent(kind, value);
      if (outcome !== 'saved') {
        setBusy(false);
        setResult(outcome);
        return;
      }
      saved.current[field] = value;
    }
    setBusy(false);
    onNext(health);
  };
  return (
    <Step title={t('welcome.consentTitle')} onSubmit={() => void go()}>
      <p>{t('welcome.consentBody')}</p>
      <label className="me-switch">
        <input
          type="checkbox"
          checked={health}
          disabled={busy}
          onChange={(e) => {
            setHealth(e.target.checked);
            if (!e.target.checked) setVoice(false);
          }}
        />
        <span>{t('welcome.consentHealth')}</span>
      </label>
      <label className="me-switch">
        <input
          type="checkbox"
          checked={voice}
          disabled={!health || busy}
          onChange={(e) => {
            setVoice(e.target.checked);
          }}
        />
        <span>{t('welcome.consentVoice')}</span>
      </label>
      <p className="text-muted">{t(health ? 'welcome.consentLater' : 'welcome.consentWithout')}</p>
      <Button type="submit" loading={busy}>
        {t('welcome.continue')}
      </Button>
      <Status result={result} onLater={onLater} />
    </Step>
  );
}

type YesNo = 'yes' | 'no' | '';

function Screening({ asks, onNext, onLater }: { asks: boolean; onNext: () => void; onLater: () => void }) {
  const { t } = useTranslation();
  const detailsId = useId();
  const [injury, setInjury] = useState<YesNo>('');
  const [condition, setCondition] = useState<YesNo>('');
  const [pregnant, setPregnant] = useState<YesNo>('');
  const [details, setDetails] = useState('');
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'failed' | 'refused' | null>(null);
  const go = async () => {
    if (!asks) {
      onNext();
      return;
    }
    if (!injury || !condition || !pregnant) {
      setMissing(true);
      return;
    }
    setMissing(false);
    setBusy(true);
    setResult(null);
    const outcome = await saveScreening({
      hasInjury: injury === 'yes',
      hasCondition: condition === 'yes',
      isPregnant: pregnant === 'yes',
      details,
    });
    // Not "saved" may still mean a copy landed (an answer lost, or another device first): ask.
    if (outcome === 'saved' || (await screeningSaved())) {
      setBusy(false);
      onNext();
      return;
    }
    setBusy(false);
    setResult(outcome);
  };
  const question = (label: string, value: YesNo, set: (v: YesNo) => void) => (
    <div className="welcome-row">
      <span className="field-label" aria-hidden="true">
        {label}
      </span>
      <Segmented<YesNo>
        label={label}
        value={value}
        onChange={set}
        options={[
          { value: 'yes', label: t('welcome.yes') },
          { value: 'no', label: t('welcome.no') },
        ]}
      />
    </div>
  );
  return (
    <Step title={t('welcome.screeningTitle')} onSubmit={() => void go()}>
      {asks && (
        <>
          <p>{t('welcome.screeningBody')}</p>
          {question(t('welcome.injury'), injury, setInjury)}
          {question(t('welcome.condition'), condition, setCondition)}
          {question(t('welcome.pregnant'), pregnant, setPregnant)}
          <div className="welcome-row">
            <label htmlFor={detailsId} className="field-label">
              {t('welcome.details')}
            </label>
            <textarea
              id={detailsId}
              className="field-input welcome-details"
              maxLength={2000}
              rows={3}
              value={details}
              onChange={(e) => {
                setDetails(e.target.value);
              }}
            />
          </div>
        </>
      )}
      <p className="welcome-note">{t('welcome.disclaimer')}</p>
      <div className="welcome-actions">
        <Button type="submit" loading={busy}>
          {t('welcome.understood')}
        </Button>
        {asks && result && (
          <Button type="button" variant="quiet" onClick={onLater}>
            {t('welcome.later')}
          </Button>
        )}
      </div>
      <p className="field-hint" role="status">
        {/* Gone once every question has an answer, so it never asks for what's already done. */}
        {missing && (!injury || !condition || !pregnant)
          ? t('welcome.answerAll')
          : result && t(SAVE_MESSAGE[result])}
      </p>
    </Step>
  );
}

function Install({ onNext }: { onNext: () => void }) {
  const { t } = useTranslation();
  const ios = detectPlatform() === 'ios-browser';
  const [offered, setOffered] = useState(canOfferInstall);
  const [added, setAdded] = useState(wasInstalled);
  useEffect(
    () =>
      onInstallChange(() => {
        setOffered(canOfferInstall());
        if (wasInstalled()) setAdded(true);
      }),
    [],
  );
  const next = useRef(onNext);
  useEffect(() => {
    next.current = onNext;
  });
  // Installed, from the button or the browser's own menu or address bar: it says so, then carries
  // on by itself (Continue is there for anyone quicker).
  useEffect(() => {
    if (!added) return;
    const id = setTimeout(() => {
      next.current();
    }, ADDED_PAUSE_MS);
    return () => {
      clearTimeout(id);
    };
  }, [added]);
  const carryOn = useRef<HTMLButtonElement>(null);
  const install = async () => {
    if ((await offerInstall()) === 'accepted') setAdded(true);
    // The Install button has gone with the offer: the focus moves to the way on, never to the page.
    else carryOn.current?.focus();
  };
  if (added) {
    return (
      // Its own step, so its heading takes the focus and a screen reader says it.
      <Step key="installed" title={t('welcome.installedTitle')} onSubmit={onNext}>
        <p className="text-muted">{t('welcome.installedBody')}</p>
        <Button type="submit">{t('welcome.continue')}</Button>
      </Step>
    );
  }
  return (
    <Step key="install" title={t('welcome.installTitle')} onSubmit={onNext}>
      <p className="text-muted">{t('welcome.installWhy')}</p>
      {offered ? (
        // Where the instructions were, so an offer arriving late never puts Install under a finger
        // on its way to Continue.
        <Button type="button" onClick={() => void install()}>
          {t('welcome.installNow')}
        </Button>
      ) : ios ? (
        <ol className="join-steps">
          {(
            [
              ['share', 'join.installStep1'],
              ['add', 'join.installStep2'],
              ['home', 'welcome.installStep3'],
            ] as const satisfies readonly (readonly [UiGlyphName, string])[]
          ).map(([glyph, key]) => (
            <li key={key} className="join-steps-item">
              <UiGlyph name={glyph} className="join-steps-glyph" />
              <span>{t(key)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p>{t('welcome.installOther')}</p>
      )}
      <Button ref={carryOn} type="submit" variant={offered ? 'secondary' : 'primary'}>
        {t(offered ? 'welcome.later' : 'welcome.continue')}
      </Button>
    </Step>
  );
}

function Reminders({ onNext }: { onNext: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const turnOn = async () => {
    setBusy(true);
    // Asked on the tap itself (browsers ignore a request that no tap started); once allowed, this
    // browser is saved for reminders. Any outcome moves on: Me can turn them on later.
    await turnOnPush(localUserId());
    // Asks the browser to keep this app's saved data under storage pressure.
    if ('storage' in navigator && 'persist' in navigator.storage) {
      await navigator.storage.persist().catch(() => false);
    }
    onNext();
  };
  return (
    <Step title={t('welcome.remindersTitle')} onSubmit={() => void turnOn()}>
      <p>{t('welcome.remindersBody')}</p>
      <div className="welcome-actions">
        <Button type="submit" loading={busy}>
          {t('welcome.remindersOn')}
        </Button>
        <Button type="button" variant="quiet" disabled={busy} onClick={onNext}>
          {t('welcome.later')}
        </Button>
      </div>
    </Step>
  );
}
