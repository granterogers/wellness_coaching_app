import { useTranslation } from 'react-i18next';
import { signOut } from '@/adapters/auth';
import { Brand } from '@/ui/Brand';
import { Button } from '@/ui/Button';
import { CoachGate, toCoachSignIn } from './CoachGate';

export default function CoachApp() {
  return (
    <CoachGate>
      <CoachHome />
    </CoachGate>
  );
}

function CoachHome() {
  const { t } = useTranslation();
  return (
    <>
      <header className="coach-bar">
        <Brand />
        <Button variant="quiet" onClick={() => void signOut(toCoachSignIn)}>
          {t('coach.signOut')}
        </Button>
      </header>
      <main className="coach-main">
        <h1 className="font-display text-title">{t('coach.title')}</h1>
      </main>
    </>
  );
}
