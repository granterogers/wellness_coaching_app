import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { signOut } from '@/adapters/auth';
import { formatLocale } from '@/i18n';
import { Button } from '@/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { TextField } from '@/ui/TextField';
import { toCoachSignIn } from '../CoachGate';
import { useMinute } from '../useMinute';
import {
  afterSave,
  BOOKING_KEY,
  linkState,
  saveBookingLink,
  useBookingLink,
  useUnmatched,
  type BookingLink,
  type Unmatched,
} from './data';
import { normaliseBookingLink } from './link';

/**
 * Calendly (brief §8): the link clients book through, whether bookings are arriving, and the
 * bookings the sync couldn't match to a client. Nothing here is health data.
 */
export function Bookings() {
  const { t } = useTranslation();
  const link = useBookingLink();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <main className="coach-main bookings">
      <header className="bookings-head">
        <h1 ref={heading} tabIndex={-1} className="font-display text-title">
          {t('coach.bookings.title')}
        </h1>
        <p className="client-sub">{t('coach.bookings.intro')}</p>
      </header>
      <section className="bookings-section" aria-labelledby="bookings-link">
        <h2 id="bookings-link" className="bookings-heading">
          {t('coach.bookings.linkTitle')}
        </h2>
        {link.data ? (
          <LinkForm link={link.data} />
        ) : link.isError ? (
          <ErrorState
            title={t('coach.bookings.errorTitle')}
            body={t('coach.bookings.errorBody')}
            retryLabel={t('coach.retry')}
            onRetry={() => void link.refetch()}
          />
        ) : (
          <Skeleton lines={2} label={t('coach.bookings.loading')} />
        )}
      </section>
      <UnmatchedList />
    </main>
  );
}

function LinkForm({ link }: { link: BookingLink }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(link.url ?? '');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState<'save' | 'remove' | null>(null);
  // Two regions always in the page, so an answer is announced whichever kind it is.
  const [alert, setAlert] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const now = useMinute();
  const state = linkState(link, now.getTime());

  async function save(next: string, action: 'save' | 'remove') {
    setAlert('');
    setSaving(action);
    const outcome = await saveBookingLink(next);
    setSaving(null);
    switch (outcome.kind) {
      case 'saved':
        queryClient.setQueryData<BookingLink>(BOOKING_KEY, afterSave(link, outcome.url, new Date()));
        setValue(outcome.url ?? '');
        // Remove goes with the link: focus stays in the form, on the field.
        if (outcome.url === null) input.current?.focus();
        return;
      case 'signed-out':
        void signOut(toCoachSignIn);
        return;
      case 'invalid':
        setError(t('coach.bookings.invalid'));
        input.current?.focus();
        return;
      case 'taken':
        setError(t('coach.bookings.taken'));
        input.current?.focus();
        return;
      case 'offline':
        setAlert(t('coach.bookings.offline'));
        return;
      default:
        setAlert(t('coach.bookings.saveFailed'));
    }
  }

  function onSubmit(e: SyntheticEvent) {
    e.preventDefault();
    if (saving) return;
    const normalised = normaliseBookingLink(value);
    if (normalised === null) {
      // An empty field is a link not pasted yet, not a wrong one.
      setError(t(value.trim() === '' ? 'coach.bookings.empty' : 'coach.bookings.invalid'));
      input.current?.focus();
      return;
    }
    setError(undefined);
    void save(normalised, 'save');
  }

  return (
    <form className="bookings-form" onSubmit={onSubmit} noValidate>
      <TextField
        ref={input}
        label={t('coach.bookings.linkLabel')}
        hint={t('coach.bookings.linkHint')}
        error={error}
        type="url"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(undefined);
        }}
      />
      <div className="bookings-actions">
        <Button type="submit" loading={saving === 'save'} disabled={saving !== null}>
          {t('coach.bookings.save')}
        </Button>
        {link.url !== null && (
          <Button
            variant="quiet"
            loading={saving === 'remove'}
            disabled={saving !== null}
            onClick={() => {
              setError(undefined);
              void save('', 'remove');
            }}
          >
            {t('coach.bookings.remove')}
          </Button>
        )}
      </div>
      {/* Saving or removing changes this line, so it says what happened (a live region, always there). */}
      <p className="bookings-state" data-state={state} role="status">
        {t(`coach.bookings.state.${state}`)}
      </p>
      <p className="bookings-alert" role="alert">
        {alert}
      </p>
    </form>
  );
}

function UnmatchedList() {
  const { t, i18n } = useTranslation();
  const unmatched = useUnmatched();
  const lang = formatLocale(i18n.language);
  const formats = useMemo(
    () => ({
      day: new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short' }),
      time: new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }),
    }),
    [lang],
  );
  // A line of its own, so it starts with a capital (Spanish weekdays are lower case).
  const capital = (text: string) => text.charAt(0).toLocaleUpperCase(lang) + text.slice(1);
  const when = (u: Unmatched) =>
    t('coach.bookings.when', {
      day: capital(formats.day.format(new Date(u.startsAt))),
      from: formats.time.format(new Date(u.startsAt)),
      to: formats.time.format(new Date(u.endsAt)),
    });

  return (
    <section className="bookings-section" aria-labelledby="bookings-unmatched">
      <h2 id="bookings-unmatched" className="bookings-heading">
        {t('coach.bookings.unmatchedTitle')}
      </h2>
      <p className="client-sub">{t('coach.bookings.unmatchedIntro')}</p>
      {unmatched.data ? (
        unmatched.data.length === 0 ? (
          <EmptyState title={t('coach.bookings.unmatchedEmpty')} />
        ) : (
          <ul className="bookings-list">
            {unmatched.data.map((u, i) => (
              <li
                // A cancelled booking and its rebooking can share a time and an email.
                key={`${i} ${u.startsAt} ${u.email}`}
                className="bookings-item"
                data-cancelled={u.cancelled || undefined}
              >
                <span className="bookings-who">{u.name}</span>
                <span className="bookings-email">{u.email}</span>
                <span className="bookings-when">
                  <time dateTime={u.startsAt}>{when(u)}</time>
                  {u.cancelled && ` · ${t('coach.bookings.cancelled')}`}
                </span>
              </li>
            ))}
          </ul>
        )
      ) : unmatched.isError ? (
        <ErrorState
          title={t('coach.bookings.errorTitle')}
          body={t('coach.bookings.errorBody')}
          retryLabel={t('coach.retry')}
          onRetry={() => void unmatched.refetch()}
        />
      ) : (
        <Skeleton lines={2} label={t('coach.bookings.loading')} />
      )}
    </section>
  );
}
