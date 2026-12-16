import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { signOut } from '@/adapters/auth';
import { Brand } from '@/ui/Brand';
import { Button } from '@/ui/Button';
import { CoachGate, toCoachSignIn } from './CoachGate';
import { InviteForm } from './InviteForm';
import { RosterPanel } from './roster/Roster';

export default function CoachApp() {
  return (
    <CoachGate>
      <CoachHome />
    </CoachGate>
  );
}

function CoachHome() {
  const { t } = useTranslation();
  // Arriving from the code step, focus would otherwise drop to the page: start at the heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <>
      <header className="coach-bar">
        <Brand />
        <Button variant="quiet" onClick={() => void signOut(toCoachSignIn)}>
          {t('coach.signOut')}
        </Button>
      </header>
      <main className="coach-main">
        <h1 ref={heading} tabIndex={-1} className="font-display text-title">
          {t('coach.title')}
        </h1>
        <RosterPanel />
        <InviteForm />
      </main>
    </>
  );
}
