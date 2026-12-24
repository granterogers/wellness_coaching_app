import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { HeroOrbit } from '@/ui/HeroOrbit';
import { useMe } from './me/data';
import { DeleteAccount, SignOut, YourData } from './Me';

/**
 * In place of the app once coaching has ended (or the invite was withdrawn): the client no longer
 * uses the app, but their data stays theirs, so downloading it (the one primary action) and deleting
 * the account remain (UK GDPR), with signing out. Opens on Grant's logo in its light, as sign-in
 * does. No tabs. Focus starts on the heading, as this may replace a screen that was showing.
 */
export function CoachingEnded({ state }: { state: 'ended' | 'withdrawn' }) {
  const { t } = useTranslation();
  const dataId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const timeZone = useMe().data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <main className="client-page coaching-ended">
      <HeroOrbit />
      <h1 ref={heading} tabIndex={-1} className="font-display text-title">
        {t(`ended.${state}.title`)}
      </h1>
      <p className="sheet-body">{t(`ended.${state}.body`)}</p>
      <YourData headingId={dataId} timeZone={timeZone} primary />
      <DeleteAccount />
      <SignOut quiet />
    </main>
  );
}
