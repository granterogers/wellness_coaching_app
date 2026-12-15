import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { signOut } from '@/adapters/auth';
import { Button } from '@/ui/Button';

export function Me() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <main className="client-page">
      <h1 className="font-display text-title">{t('me.title')}</h1>
      <Button
        variant="secondary"
        loading={busy}
        onClick={() => {
          setBusy(true);
          void signOut();
        }}
      >
        {t('me.signOut')}
      </Button>
    </main>
  );
}
