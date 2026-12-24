import { useEffect, useId, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { signOut } from '@/adapters/auth';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { Segmented } from '@/ui/Segmented';
import { TextField } from '@/ui/TextField';
import { isPlausibleEmail, normaliseEmail } from '@/shared/join';
import './i18n';
import { toCoachSignIn } from './CoachGate';
import { EMAIL_MAX, inviteClient, NAME_MAX, timeZones, type InviteOutcome } from './invite';

type Locale = 'en' | 'es';

/** The coach's half of the invite flow (brief §5): name, email, language, time zone, Invite. */
export function InviteForm() {
  const { t } = useTranslation();
  const zones = useMemo(() => timeZones(), []);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [locale, setLocale] = useState<Locale>('en');
  const [timezone, setTimezone] = useState(zones[0] ?? 'Europe/London');
  const [nameError, setNameError] = useState<string>();
  const [emailError, setEmailError] = useState<string>();
  const [sending, setSending] = useState(false);
  // The last answer: success is a status (polite), anything that needs action is an alert.
  const [result, setResult] = useState<{ tone: 'status' | 'alert'; text: string } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const zoneId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  // Where focus goes once the answer is on screen. The Invite button is disabled while sending,
  // which drops keyboard focus to the page, so every answer puts it somewhere useful.
  const focusNext = useRef<'name' | 'email' | 'submit' | null>(null);

  useEffect(() => {
    if (sending || !focusNext.current) return;
    const target = focusNext.current;
    focusNext.current = null;
    if (target === 'name') nameRef.current?.focus();
    else if (target === 'email') emailRef.current?.focus();
    else formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
  }, [sending, result]);

  function message(outcome: InviteOutcome, entered: { name: string; address: string; locale: Locale }) {
    switch (outcome.kind) {
      case 'invited':
      case 'resent': {
        // Someone who has signed in before keeps their saved name and language; say so.
        const name = outcome.name ?? entered.name;
        const kept =
          name !== entered.name || (outcome.locale !== undefined && outcome.locale !== entered.locale)
            ? ` ${t('invite.keptDetails')}`
            : '';
        if (outcome.email === 'failed')
          return { tone: 'alert' as const, text: t('invite.emailFailed', { name }) + kept };
        return {
          tone: 'status' as const,
          text: t(outcome.kind === 'invited' ? 'invite.sent' : 'invite.resent', { name }) + kept,
        };
      }
      case 'refused':
        return {
          tone: 'alert' as const,
          text: t(`invite.refused.${outcome.reason}`, { email: entered.address }),
        };
      case 'invalid':
        return { tone: 'alert' as const, text: t('invite.invalid') };
      case 'offline':
        return { tone: 'alert' as const, text: t('invite.offline') };
      case 'unknown':
        return { tone: 'alert' as const, text: t('invite.unknown') };
      default:
        return { tone: 'alert' as const, text: t('invite.error') };
    }
  }

  async function onSubmit(e: SyntheticEvent) {
    e.preventDefault();
    // Belt and braces: the disabled button already blocks a second submit while sending.
    if (sending) return;
    setResult(null);
    const name = fullName.trim().replace(/\s+/g, ' ');
    const address = normaliseEmail(email);
    const badName = name === '';
    const badEmail = !isPlausibleEmail(address);
    setNameError(badName ? t('invite.nameMissing') : undefined);
    setEmailError(badEmail ? t('invite.emailInvalid') : undefined);
    if (badName) {
      nameRef.current?.focus();
      return;
    }
    if (badEmail) {
      emailRef.current?.focus();
      return;
    }
    // The live regions were emptied above, so the same message twice in a row is announced again.
    setSending(true);
    const outcome = await inviteClient({ fullName: name, email: address, locale, timezone });
    setSending(false);
    if (outcome.kind === 'signed-out') {
      void signOut(toCoachSignIn);
      return;
    }
    setResult(message(outcome, { name, address, locale }));
    const sent = (outcome.kind === 'invited' || outcome.kind === 'resent') && outcome.email === 'sent';
    // The address is the cause of a refusal or a rejection; otherwise Invite is the next step.
    focusNext.current = sent
      ? 'name'
      : outcome.kind === 'refused' || outcome.kind === 'invalid'
        ? 'email'
        : 'submit';
    if (sent) {
      // A fresh form for the next person: language and time zone go back to the defaults too,
      // so nobody is invited in the last client's language by accident.
      setFullName('');
      setEmail('');
      setLocale('en');
      setTimezone(zones[0] ?? 'Europe/London');
    }
  }

  return (
    <section className="coach-panel" aria-labelledby="invite-title">
      <h2 id="invite-title" className="coach-panel-title">
        {t('invite.title')}
      </h2>
      <form ref={formRef} className="invite-form" noValidate onSubmit={(e) => void onSubmit(e)}>
        <TextField
          ref={nameRef}
          label={t('invite.nameLabel')}
          error={nameError}
          maxLength={NAME_MAX}
          autoComplete="off"
          value={fullName}
          onChange={(e) => {
            setFullName(e.target.value);
            setNameError(undefined);
            setResult(null);
          }}
        />
        <TextField
          ref={emailRef}
          label={t('invite.emailLabel')}
          error={emailError}
          type="email"
          maxLength={EMAIL_MAX}
          inputMode="email"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setEmailError(undefined);
            setResult(null);
          }}
        />
        <div className="field">
          <span className="field-label" aria-hidden="true">
            {t('invite.languageLabel')}
          </span>
          <Segmented<Locale>
            label={t('invite.languageLabel')}
            options={[
              { value: 'en', label: 'English' },
              { value: 'es', label: 'Español' },
            ]}
            value={locale}
            onChange={setLocale}
          />
        </div>
        <div className="field">
          <label htmlFor={zoneId} className="field-label">
            {t('invite.timezoneLabel')}
          </label>
          <span className="field-select">
            <select
              id={zoneId}
              className="field-input"
              value={timezone}
              onChange={(e) => {
                setTimezone(e.target.value);
              }}
            >
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
            <UiGlyph name="chevron" className="field-select-glyph" />
          </span>
        </div>
        <Button type="submit" loading={sending}>
          {t('invite.submit')}
        </Button>
      </form>
      {/* Both regions stay in the page so a message is announced when it arrives. */}
      <p role="status" className="invite-result">
        {result?.tone === 'status' ? result.text : ''}
      </p>
      <p role="alert" className="invite-result">
        {result?.tone === 'alert' ? result.text : ''}
      </p>
    </section>
  );
}
