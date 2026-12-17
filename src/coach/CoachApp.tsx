import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Route, Routes } from 'react-router';
import { signOut } from '@/adapters/auth';
import { Brand } from '@/ui/Brand';
import { Button } from '@/ui/Button';
import { NotFound } from '@/app/NotFound';
import { CoachGate, toCoachSignIn } from './CoachGate';
import { InviteForm } from './InviteForm';
import { ClientBrief } from './client/ClientBrief';
import { ClientDetail } from './client/ClientDetail';
import { useRosterLive } from './roster/data';
import './i18n';
import { RosterPanel } from './roster/Roster';

export default function CoachApp() {
  return (
    <CoachGate>
      <CoachShell />
    </CoachGate>
  );
}

/** The coach area once signed in at AAL2: one bar, one live channel, one page at a time. */
function CoachShell() {
  const { t } = useTranslation();
  useRosterLive();
  return (
    <>
      <header className="coach-bar">
        <Brand />
        <Button variant="quiet" onClick={() => void signOut(toCoachSignIn)}>
          {t('coach.signOut')}
        </Button>
      </header>
      <Routes>
        <Route index element={<CoachHome />} />
        <Route path="clients/:clientId" element={<ClientDetail />} />
        <Route path="clients/:clientId/brief" element={<ClientBrief />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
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
    <main className="coach-main">
      <h1 ref={heading} tabIndex={-1} className="font-display text-title">
        {t('coach.title')}
      </h1>
      <RosterPanel />
      <InviteForm />
    </main>
  );
}
