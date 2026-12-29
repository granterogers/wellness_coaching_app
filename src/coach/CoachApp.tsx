import { useEffect, useRef, useState } from 'react';
import { CoachNotFound } from './CoachNotFound';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Route, Routes, useLocation, useMatch, useNavigate } from 'react-router';
import { signOut } from '@/adapters/auth';
import { Brand } from '@/ui/Brand';
import { Button } from '@/ui/Button';
import { CoachGate, toCoachSignIn } from './CoachGate';
import { InviteForm } from './InviteForm';
import { ClientBrief } from './client/ClientBrief';
import { ClientDetail } from './client/ClientDetail';
import { Bookings } from './bookings/Bookings';
import { Library } from './library/Library';
import { PracticeEditor } from './library/PracticeEditor';
import { StarterTechniques } from './library/StarterTechniques';
import { SupplementLibrary } from './supplements/SupplementLibrary';
import { ProgrammeEditor } from './programme/ProgrammeEditor';
import { useRosterLive } from './roster/data';
import './i18n';
import { RosterPanel } from './roster/Roster';
import { Notifications } from './notifications/Notifications';
import { Usage } from './usage/Usage';
import { useJumpTo } from './jump';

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
  // The roster and every client's pages are the Clients area.
  const home = useMatch('/coach');
  const client = useMatch('/coach/clients/*');
  const inClients = home !== null || client !== null;
  return (
    <>
      <header className="coach-bar">
        <Brand />
        <nav className="coach-nav" aria-label={t('coach.nav.label')}>
          <Link to="/coach" className="coach-nav-link" aria-current={inClients ? 'page' : undefined}>
            {t('coach.nav.clients')}
          </Link>
          <NavLink to="/coach/library" className="coach-nav-link">
            {t('coach.nav.library')}
          </NavLink>
          <NavLink to="/coach/bookings" className="coach-nav-link">
            {t('coach.nav.bookings')}
          </NavLink>
          <NavLink to="/coach/notifications" className="coach-nav-link">
            {t('coach.nav.notifications')}
          </NavLink>
          <NavLink to="/coach/usage" className="coach-nav-link">
            {t('coach.nav.usage')}
          </NavLink>
        </nav>
        <Button variant="quiet" onClick={() => void signOut(toCoachSignIn)}>
          {t('coach.signOut')}
        </Button>
      </header>
      <Routes>
        <Route index element={<CoachHome />} />
        {/* The home page opened at one of its parts (docs/COACH_ADDRESSES.md). */}
        <Route path="invite" element={<CoachHome part="#invite-title" />} />
        <Route path="members" element={<CoachHome part="#roster-members" />} />
        <Route path="past" element={<CoachHome part="#roster-past" />} />
        <Route path="clients/:clientId" element={<ClientDetail />} />
        <Route path="clients/:clientId/brief" element={<ClientBrief />} />
        <Route path="clients/:clientId/programme" element={<ProgrammeEditor />} />
        {/* A part of the client's page: sessions, notes, health… (CLIENT_PARTS). */}
        <Route path="clients/:clientId/:part" element={<ClientDetail />} />
        <Route path="library" element={<Library />} />
        <Route path="library/new" element={<PracticeEditor />} />
        <Route path="library/starter" element={<StarterTechniques />} />
        <Route path="library/supplements" element={<SupplementLibrary />} />
        <Route path="library/:practiceId" element={<PracticeEditor />} />
        <Route path="bookings" element={<Bookings />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="usage" element={<Usage />} />
        <Route path="*" element={<CoachNotFound />} />
      </Routes>
    </>
  );
}

function CoachHome({ part }: { part?: string }) {
  const { t } = useTranslation();
  // Arriving from the code step, focus would otherwise drop to the page: start at the heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  // After the heading: an address naming a part of the page (the invite form) opens there instead.
  useJumpTo(part);
  // A message from the page the coach came from (an invite withdrawn there): taken out of history
  // at once, and written into the region a moment after mounting, so it is announced.
  const location = useLocation();
  const navigate = useNavigate();
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const state: unknown = location.state;
    if (typeof state !== 'object' || state === null || !('said' in state) || typeof state.said !== 'string')
      return;
    const said = state.said;
    void navigate('.', { replace: true, state: null });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setNotice(said);
    }, 150);
  }, [location.state, navigate]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  return (
    <main className="coach-main">
      <div className="coach-home-roster">
        <header className="coach-head">
          {/* The roster's own title: the coach bar's "Clients" is where this page is. */}
          <h1 id="coach-home-title" ref={heading} tabIndex={-1} className="font-display text-title">
            {t('coach.roster.title')}
          </h1>
          {/* Empty when the page mounts; the notice arrives as a change, so it is announced. */}
          <p className="client-sub" role="status">
            {notice}
          </p>
        </header>
        <RosterPanel labelledBy="coach-home-title" />
      </div>
      <InviteForm />
    </main>
  );
}
