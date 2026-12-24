import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from './me/data';
import { DeleteAccount, SignOut, YourData } from './Me';

/**
 * In place of the app once coaching has ended (or the invite was withdrawn): the client no longer
 * uses the app, but their data stays theirs, so downloading it and deleting the account remain
 * (UK GDPR), with signing out. No tabs.
 */
export function CoachingEnded({ state }: { state: 'ended' | 'withdrawn' }) {
  const { t } = useTranslation();
  const dataId = useId();
  const timeZone = useMe().data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <main className="client-page coaching-ended">
      <h1 className="font-display text-title">{t(`ended.${state}.title`)}</h1>
      <p className="sheet-body">{t(`ended.${state}.body`)}</p>
      <YourData headingId={dataId} timeZone={timeZone} />
      <DeleteAccount />
      <SignOut />
    </main>
  );
}
