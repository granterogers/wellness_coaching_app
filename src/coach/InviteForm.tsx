import { useId, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { signOut } from '@/adapters/auth';
import { Button } from '@/ui/Button';
import { Segmented } from '@/ui/Segmented';
import { TextField } from '@/ui/TextField';
import { isPlausibleEmail, normaliseEmail } from '@/shared/join';
import { toCoachSignIn } from './CoachGate';
import { inviteClient, timeZones, type InviteOutcome } from './invite';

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

  function message(outcome: InviteOutcome, name: string, address: string) {
    switch (outcome.kind) {
      case 'invited':
      case 'resent':
        if (outcome.email === 'failed')
          return { tone: 'alert' as const, text: t('invite.emailFailed', { name }) };
        return {
          tone: 'status' as const,
          text: t(outcome.kind === 'invited' ? 'invite.sent' : 'invite.resent', { name }),
        };
      case 'refused':
        return { tone: 'alert' as const, text: t(`invite.refused.${outcome.reason}`, { email: address }) };
      case 'invalid':
        return { tone: 'alert' as const, text: t('invite.invalid') };
      case 'offline':
        return { tone: 'alert' as const, text: t('invite.offline') };
      default:
        return { tone: 'alert' as const, text: t('invite.error') };
    }
  }

  async function onSubmit(e: SyntheticEvent) {
    e.preventDefault();
    if (sending) return;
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
    setSending(true);
    // Empty the live regions first, so the same message twice in a row is announced again.
    setResult(null);
    const outcome = await inviteClient({ fullName: name, email: address, locale, timezone });
    setSending(false);
    if (outcome.kind === 'signed-out') {
      void signOut(toCoachSignIn);
      return;
    }
    setResult(message(outcome, name, address));
    if ((outcome.kind === 'invited' || outcome.kind === 'resent') && outcome.email === 'sent') {
      setFullName('');
      setEmail('');
      nameRef.current?.focus();
    }
  }

  return (
    <section className="coach-panel" aria-labelledby="invite-title">
      <h2 id="invite-title" className="text-prompt font-display">
        {t('invite.title')}
      </h2>
      <form className="invite-form" noValidate onSubmit={(e) => void onSubmit(e)}>
        <TextField
          ref={nameRef}
          label={t('invite.nameLabel')}
          error={nameError}
          autoComplete="off"
          value={fullName}
          onChange={(e) => {
            setFullName(e.target.value);
            setNameError(undefined);
          }}
        />
        <TextField
          ref={emailRef}
          label={t('invite.emailLabel')}
          error={emailError}
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setEmailError(undefined);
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
