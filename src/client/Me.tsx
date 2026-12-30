import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { localUserId, signOut } from '@/adapters/auth';
import type { PushState } from '@/adapters/push';
import { PUSH_CHANGED } from '@/adapters/push-device';
import type { Theme } from '@/app/preferences';
import { formatLocale, pickLocale, type Locale } from '@/i18n';
import { consentsByKind, type Consent, type ConsentKind } from '@/shared/consent';
import { canonicalZone, sameZone, zoneChoices } from '@/shared/zones';
import { Button } from '@/ui/Button';
import { Segmented } from '@/ui/Segmented';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { saveMe, setConsent, useMe, type MeData, type SaveResult } from './me/data';
import { deleteMyAccount, leaveDeleted, type DeleteResult } from './me/deleteAccount';
import { downloadMyData, type ExportResult } from './me/export';
import { MeProfile } from './me/MeProfile';
import { QuietBoundary } from '@/ui/QuietBoundary';
import { useOffline, waitingForConnection } from './useOffline';
import { calendarFeedLoaded, LoadedCalendarFeed, loadCalendarFeed } from './calendar/load';

const MeProgress = lazy(() => import('./points/screens').then((m) => ({ default: m.MeProgress })));
// How long Me waits for the calendar section's code before showing without it (it would arrive
// later and move what's under a tap).
const FEED_WAIT_MS = 1500;

/** Every IANA zone the browser knows, each once by today's name, or just the current one where it can't list them. */
function timeZones(current: string): string[] {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return zoneChoices(all, current);
}

/** This device's zone by today's name (Chrome says Asia/Calcutta for Asia/Kolkata). */
const deviceZone = () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone ? canonicalZone(zone) : zone;
};

// Push code loads with the device row, not with the app's first screen.
const push = () => import('@/adapters/push');

const MESSAGE = { saved: 'me.saved', refused: 'me.refused', failed: 'me.notSaved' } as const;

export function Me() {
  const { t } = useTranslation();
  const query = useMe();
  const offline = useOffline();
  // The calendar section's code (a separate chunk, so the first load doesn't grow; the shell starts
  // it early). Me's content waits a moment for it, then shows with it or without it for this visit,
  // never adding it later, where it would move what's under a tap.
  const [feed, setFeed] = useState<'wait' | 'ready' | 'none'>(() =>
    calendarFeedLoaded() ? 'ready' : 'wait',
  );
  useEffect(() => {
    if (feed !== 'wait') return;
    const settle = (next: 'ready' | 'none') => {
      setFeed((now) => (now === 'wait' ? next : now));
    };
    const giveUp = setTimeout(() => {
      settle('none');
    }, FEED_WAIT_MS);
    void loadCalendarFeed().then((section) => {
      settle(section ? 'ready' : 'none');
    });
    return () => {
      clearTimeout(giveUp);
    };
  }, [feed]);
  return (
    <main className="client-page me">
      <h1 className="font-display text-title">{t('me.title')}</h1>
      {query.data ? (
        feed === 'wait' ? (
          <Skeleton lines={4} label={t('me.loading')} />
        ) : (
          <MeLoaded data={query.data} calendar={feed === 'ready'} />
        )
      ) : query.isError ? (
        <ErrorState
          title={t('ui.errorTitle')}
          body={t('me.errorBody')}
          retryLabel={t('ui.retry')}
          onRetry={() => void query.refetch()}
        />
      ) : waitingForConnection(query, offline) ? (
        // Never loaded on this device, and offline: the read waits for the connection. Say so.
        <EmptyState title={t('ui.offlineTitle')} body={t('me.offlineBody')} />
      ) : (
        <Skeleton lines={4} label={t('me.loading')} />
      )}
      {/* After the settings and the calendar, so nothing above them moves when it loads. */}
      <QuietBoundary>
        <Suspense fallback={null}>
          <MeProgress />
        </Suspense>
      </QuietBoundary>
      <Help />
      <SignOut />
      <DeleteAccount />
    </main>
  );
}

function MeLoaded({ data, calendar }: { data: MeData; calendar: boolean }) {
  const { t, i18n } = useTranslation();
  // Kept as a key, so the message follows a switch of language. `n` gives each answer a new node,
  // so a second "Saved" is announced too.
  const [status, setStatus] = useState<{ key: string; n: number } | null>(null);
  // Null clears it, where the message is said elsewhere (the device row's own line).
  const say = (key: string | null) => {
    setStatus((s) => (key === null ? null : { key, n: (s?.n ?? 0) + 1 }));
  };
  const report = (result: SaveResult) => {
    say(MESSAGE[result]);
  };
  const zoneId = useId();
  const reminderId = useId();
  const zoneSelect = useRef<HTMLSelectElement>(null);
  const [params, setParams] = useSearchParams();
  // The reminder field follows the server's time (another device, a reload) until the client types
  // a different one, and again once that time is saved (unless they've typed another since) or
  // they type the server's own back. A save that fails keeps what they typed: the time on screen
  // goes back to the server's, but the field doesn't follow it there.
  const [reminder, setReminder] = useState(data.reminderTime ?? '');
  const [reminderEdited, setReminderEdited] = useState(false);
  // What the field holds now, for a save's answer that arrives after more typing.
  const reminderNow = useRef(reminder);
  useEffect(() => {
    reminderNow.current = reminder;
  }, [reminder]);
  const [reminderBase, setReminderBase] = useState(data.reminderTime);
  if (data.reminderTime !== reminderBase) {
    setReminderBase(data.reminderTime);
    if (!reminderEdited) setReminder(data.reminderTime ?? '');
  }
  const device = deviceZone();
  const zone = canonicalZone(data.timezone);
  // Hundreds of zones: listed once per zone, not on every keystroke elsewhere on the screen.
  const zones = useMemo(() => timeZones(zone), [zone]);

  return (
    <>
      <MeProfile name={data.fullName} photoPath={data.photoPath ?? null} />

      <section className="me-section" aria-labelledby={`${zoneId}-settings`}>
        <h2 id={`${zoneId}-settings`} className="me-section-title">
          {t('me.settings')}
        </h2>

        <div className="me-row">
          <span className="field-label" aria-hidden="true">
            {t('me.language')}
          </span>
          <Segmented<Locale>
            label={t('me.language')}
            // Opened from a ?lang= link, the language on screen is the one shown as chosen, so
            // the account's own language can be picked to leave the link's.
            value={params.has('lang') ? pickLocale([i18n.language]) : data.locale}
            onChange={(locale) => {
              // A choice made here outranks the ?lang= link the page was opened with.
              if (params.has('lang'))
                setParams(
                  (p) => {
                    p.delete('lang');
                    return p;
                  },
                  { replace: true },
                );
              void saveMe({ locale }).then(report);
            }}
            options={[
              { value: 'en', label: 'English' },
              { value: 'es', label: 'Español' },
            ]}
          />
        </div>

        <div className="me-row">
          <span className="field-label" aria-hidden="true">
            {t('ui.theme')}
          </span>
          <Segmented<Theme>
            label={t('ui.theme')}
            value={data.theme}
            onChange={(theme) => void saveMe({ theme }).then(report)}
            options={[
              { value: 'light', label: t('ui.themeLight') },
              { value: 'dark', label: t('ui.themeDark') },
              { value: 'system', label: t('ui.themeDevice') },
            ]}
          />
        </div>

        <div className="me-row">
          <label htmlFor={zoneId} className="field-label">
            {t('me.timezone')}
          </label>
          <select
            ref={zoneSelect}
            id={zoneId}
            className="field-input"
            value={zone}
            onChange={(e) => void saveMe({ timezone: e.target.value }).then(report)}
          >
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
          {device && !sameZone(device, data.timezone) && (
            <Button
              variant="secondary"
              onClick={() => {
                void saveMe({ timezone: device }).then(report);
                // This button goes once the zone matches: focus stays in the same place.
                zoneSelect.current?.focus();
              }}
            >
              {t('me.useDeviceZone', { zone: device.replaceAll('_', ' ') })}
            </Button>
          )}
        </div>

        <form
          className="me-row"
          onSubmit={(e) => {
            e.preventDefault();
            const sent = reminder;
            void saveMe({ reminderTime: sent || null }).then((result) => {
              if (result === 'saved' && reminderNow.current === sent) setReminderEdited(false);
              report(result);
            });
          }}
        >
          <label htmlFor={reminderId} className="field-label">
            {t('me.reminderTime')}
          </label>
          <p className="field-hint" id={`${reminderId}-hint`}>
            {t('me.reminderHint')}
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
              // Typing the server's own time back is no edit: the field follows the server again.
              setReminderEdited((e.target.value || null) !== data.reminderTime);
            }}
          />
          <Button type="submit" variant="secondary" disabled={(reminder || null) === data.reminderTime}>
            {t('me.reminderSave')}
          </Button>
        </form>

        <label className="me-switch">
          <input
            type="checkbox"
            checked={data.remindersEnabled}
            onChange={(e) => void saveMe({ remindersEnabled: e.target.checked }).then(report)}
          />
          <span>{t('me.reminders')}</span>
        </label>

        <DeviceReminders say={say} accountOn={data.remindersEnabled} />

        <p className="field-hint" role="status">
          {status && <span key={status.n}>{t(status.key)}</span>}
        </p>
      </section>

      <section className="me-section" aria-labelledby={`${zoneId}-privacy`}>
        <h2 id={`${zoneId}-privacy`} className="me-section-title">
          {t('me.privacy')}
        </h2>
        <p className="sheet-body">{t('me.privacyBody')}</p>
        <ul className="me-consents">
          {consentsByKind(data.consents).map(({ kind, consent }) => (
            <ConsentRow key={kind} kind={kind} consent={consent} />
          ))}
        </ul>
      </section>

      <YourData headingId={`${zoneId}-data`} timeZone={data.timezone} />

      {/* Its code is here before this shows (or it's left out for this visit), and it comes last,
          as its own read can still land a moment later: higher up, it moved the consent buttons
          under a tap (a tap meant for "Give consent" landed on the calendar feed). */}
      {calendar && (
        <QuietBoundary>
          <LoadedCalendarFeed />
        </QuietBoundary>
      )}
    </>
  );
}

export function YourData({
  headingId,
  timeZone,
  primary = false,
}: {
  headingId: string;
  timeZone: string;
  /** The screen's one primary action (the farewell), else a secondary one (Me). */
  primary?: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ExportResult | null>(null);
  return (
    <section className="me-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="me-section-title">
        {t('me.data')}
      </h2>
      <p className="sheet-body">{t('me.dataBody')}</p>
      <div className="me-consent-action">
        <Button
          variant={primary ? 'primary' : 'secondary'}
          loading={busy}
          onClick={() => {
            setBusy(true);
            setResult(null);
            void downloadMyData(timeZone).then((r) => {
              setBusy(false);
              setResult(r);
            });
          }}
        >
          {t('me.download')}
        </Button>
      </div>
      <p className="field-hint status-quiet" role="status">
        {result && t(result === 'done' ? 'me.downloadStarted' : 'me.downloadFailed')}
      </p>
    </section>
  );
}

function ConsentRow({ kind, consent }: { kind: ConsentKind; consent: Consent | null }) {
  const { t, i18n } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<SaveResult | null>(null);
  const titleId = useId();
  // Focus follows the step: the question when it opens, the row's button when it closes.
  const question = useRef<HTMLParagraphElement>(null);
  const action = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (confirming) question.current?.focus();
    else if (opened.current || (wasBusy.current && !busy)) action.current?.querySelector('button')?.focus();
    opened.current = confirming;
    wasBusy.current = busy;
  }, [confirming, busy]);
  const day = new Intl.DateTimeFormat(formatLocale(i18n.language), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const granted = consent?.granted ?? false;
  const when = granted ? consent?.granted_at : consent?.withdrawn_at;
  const state = !consent
    ? t('me.consentNone')
    : t(granted ? 'me.consentGiven' : 'me.consentWithdrawn', {
        date: when ? day.format(new Date(when)) : '',
      });
  const change = async (next: boolean) => {
    setBusy(true);
    setOutcome(null);
    const result = await setConsent(kind, next);
    setBusy(false);
    setConfirming(false);
    setOutcome(result);
  };

  return (
    <li className="me-consent" aria-labelledby={titleId}>
      <h3 id={titleId} className="me-consent-title">
        {t(`me.consent.${kind}.title`)}
      </h3>
      <p className="sheet-body">{t(`me.consent.${kind}.body`)}</p>
      <p className="me-consent-state">{state}</p>
      <div ref={action} className="me-consent-action">
        {granted && confirming ? (
          <div className="me-confirm" role="group" aria-labelledby={`${titleId}-confirm`}>
            <p id={`${titleId}-confirm`} ref={question} tabIndex={-1}>
              {t(`me.consent.${kind}.withdrawEffect`)}
            </p>
            <Button variant="secondary" loading={busy} onClick={() => void change(false)}>
              {t('me.withdrawConfirm')}
            </Button>
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
              }}
            >
              {t('me.keep')}
            </Button>
          </div>
        ) : granted ? (
          <Button
            variant="secondary"
            onClick={() => {
              setConfirming(true);
            }}
          >
            {t('me.withdraw')}
          </Button>
        ) : (
          <Button variant="secondary" loading={busy} onClick={() => void change(true)}>
            {t('me.give')}
          </Button>
        )}
      </div>
      <p className="field-hint" role="status">
        {outcome && outcome !== 'saved' ? t(MESSAGE[outcome]) : ''}
      </p>
    </li>
  );
}

/** How the app works: the guide film (/guide, the page the invite email links to). */
function Help() {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section className="me-section" aria-labelledby={id}>
      <h2 id={id} className="me-section-title">
        {t('me.help')}
      </h2>
      <p className="sheet-body">{t('me.appGuideBody')}</p>
      <Link to="/guide" className="btn btn-secondary me-help-link">
        {t('me.appGuide')}
      </Link>
    </section>
  );
}

export function SignOut({ quiet = false }: { quiet?: boolean }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <div className={quiet ? 'me-sign-out-quiet' : 'me-section'}>
      <Button
        variant={quiet ? 'quiet' : 'secondary'}
        loading={busy}
        onClick={() => {
          setBusy(true);
          void signOut();
        }}
      >
        {t('me.signOut')}
      </Button>
    </div>
  );
}

/**
 * Delete my account, confirmed twice (brief §8): what goes and the offer to download first, then
 * that it can't be undone. Focus moves to each question, and back to the button when kept.
 */
const CONFIRM_GUARD_MS = 700;
const DELETE_MESSAGE = {
  refused: 'me.deleteRefused',
  failed: 'me.deleteFailed',
  unknown: 'me.deleteUnknown',
} as const;

export function DeleteAccount() {
  const { t } = useTranslation();
  const [step, setStep] = useState<'idle' | 'explain' | 'final'>('idle');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DeleteResult | null>(null);
  // Offline, deleting can't reach the server: the buttons wait for a connection, and say so.
  const offline = useOffline();
  const titleId = useId();
  const question = useRef<HTMLParagraphElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const shown = useRef(false);
  // When the last question appeared: a second tap of a double tap on Continue must not answer it.
  const finalAt = useRef(0);
  useEffect(() => {
    if (step === 'final') finalAt.current = performance.now();
    if (step !== 'idle') question.current?.focus();
    else if (shown.current) area.current?.querySelector('button')?.focus();
    shown.current = step !== 'idle';
  }, [step]);
  const keep = () => {
    setStep('idle');
    setResult(null);
  };
  const confirm = async () => {
    if (performance.now() - finalAt.current < CONFIRM_GUARD_MS) return;
    setBusy(true);
    setResult(null);
    const r = await deleteMyAccount();
    if (r === 'deleted') {
      await leaveDeleted();
      return;
    }
    setBusy(false);
    setResult(r);
    // The button was disabled while it worked: focus goes to what happened.
    message.current?.focus();
  };

  return (
    <section className="me-section" aria-labelledby={titleId}>
      <h2 id={titleId} className="me-section-title">
        {t('me.deleteTitle')}
      </h2>
      <div ref={area} className="me-consent-action">
        {step === 'idle' ? (
          <Button
            variant="secondary"
            disabled={offline}
            aria-describedby={offline ? `${titleId}-offline` : undefined}
            onClick={() => {
              setStep('explain');
            }}
          >
            {t('me.deleteStart')}
          </Button>
        ) : (
          <div className="me-confirm" role="group" aria-labelledby={`${titleId}-q`}>
            <p id={`${titleId}-q`} ref={question} tabIndex={-1}>
              {t(step === 'explain' ? 'me.deleteExplain' : 'me.deleteFinal')}
            </p>
            {/* The last step swaps the order: where Continue was, Keep is, so a repeated tap keeps. */}
            {step === 'explain' ? (
              <>
                <Button
                  key="continue"
                  variant="secondary"
                  onClick={() => {
                    setStep('final');
                  }}
                >
                  {t('me.deleteContinue')}
                </Button>
                <Button key="keep" variant="quiet" onClick={keep}>
                  {t('me.deleteKeep')}
                </Button>
              </>
            ) : (
              <>
                <Button key="keep" variant="quiet" disabled={busy} onClick={keep}>
                  {t('me.deleteKeep')}
                </Button>
                <Button
                  key="confirm"
                  variant="secondary"
                  loading={busy}
                  disabled={offline}
                  aria-describedby={offline ? `${titleId}-offline` : undefined}
                  onClick={() => void confirm()}
                >
                  {t('me.deleteConfirm')}
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      {offline && (
        <p id={`${titleId}-offline`} className="field-hint">
          {t('me.deleteOffline')}
        </p>
      )}
      <p ref={message} className="field-hint status-quiet" role="status" tabIndex={-1}>
        {result && result !== 'deleted' && t(DELETE_MESSAGE[result])}
      </p>
    </section>
  );
}

/**
 * Push on this browser (brief §9): its state in plain words and the one action that fits. A problem
 * is said in the settings' status line (`say`), so the screen keeps one live region for settings.
 */
function DeviceReminders({ say, accountOn }: { say: (key: string | null) => void; accountOn: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  const [state, setState] = useState<PushState | 'loading'>('loading');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () => {
      void push()
        .then((p) => p.pushState(localUserId()))
        .then((s) => {
          if (live) setState(s);
        })
        // Push code didn't load (offline before it was cached): the row stays hidden.
        .catch(() => undefined);
    };
    read();
    // Opening the app re-saves (or drops) this device's subscription; show where that left it.
    window.addEventListener(PUSH_CHANGED, read);
    return () => {
      live = false;
      window.removeEventListener(PUSH_CHANGED, read);
    };
  }, []);
  const group = useRef<HTMLDivElement>(null);
  // A tap ended in blocked or unsupported: the button goes, so focus moves to the row once it shows
  // the new state, and reads that line as its description. Never on opening Me.
  const refusedByTap = useRef(false);
  useEffect(() => {
    if (!refusedByTap.current || (state !== 'blocked' && state !== 'unsupported')) return;
    refusedByTap.current = false;
    group.current?.focus();
  }, [state]);
  const act = async (on: boolean) => {
    setBusy(true);
    try {
      // Every outcome is said, so an earlier failure never lingers after a try that worked.
      if (on) {
        const result = await push()
          .then((p) => p.turnOnPush(localUserId()))
          .catch(() => 'failed' as const);
        if (result === 'on') say('me.device.turnedOn');
        else if (result === 'failed') say('me.device.failed');
        // Blocked or unsupported: the row's own line now says why, once (focus follows, above).
        else {
          say(null);
          refusedByTap.current = true;
        }
        if (result !== 'failed') setState(result);
      } else if (
        await push()
          .then((p) => p.turnOffPush())
          .catch(() => false)
      ) {
        say('me.device.turnedOff');
        setState('off');
      } else say('me.device.offFailed');
    } finally {
      setBusy(false);
    }
  };
  if (state === 'loading') return null;
  return (
    <div
      ref={group}
      className="me-row"
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-state`}
      tabIndex={-1}
    >
      <span id={`${id}-title`} className="field-label">
        {t('me.device.title')}
      </span>
      <p id={`${id}-state`} className="field-hint">
        {t(
          state === 'on' && !accountOn
            ? 'me.device.onButPaused'
            : `me.device.${state === 'install-first' ? 'installFirst' : state}`,
        )}
      </p>
      {(state === 'off' || state === 'on') && (
        <Button variant="secondary" loading={busy} onClick={() => void act(state === 'off')}>
          {t(state === 'off' ? 'me.device.turnOn' : 'me.device.turnOff')}
        </Button>
      )}
    </div>
  );
}
