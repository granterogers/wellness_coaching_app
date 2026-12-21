import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { LinkStatus } from '@/shared/flags';
import { Button } from '@/ui/Button';
import { changesFrom, StatusFailed, useSetStatus, type StatusChange } from './manage';

/**
 * Pause, resume or end coaching, or withdraw an invite (brief §10, "Clients"). Each change is
 * asked about first; ending can't be undone, so it says what follows.
 */
export function ManageSection({
  clientId,
  name,
  status,
}: {
  clientId: string;
  name: string;
  status: LinkStatus;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const askId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<StatusChange | null>(null);
  const [said, setSaid] = useState('');
  const set = useSetStatus(clientId);
  const navigate = useNavigate();
  const changes = changesFrom(status);
  const buttons = useRef(new Map<StatusChange, HTMLButtonElement>());
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);

  const failure =
    set.error instanceof StatusFailed
      ? t(
          {
            network: 'coach.manage.failedNetwork',
            refused: 'coach.manage.failedRefused',
            auth: 'coach.manage.failedAuth',
            other: 'coach.manage.failedOther',
          }[set.error.reason],
        )
      : set.error
        ? t('coach.manage.failedOther')
        : null;
  // A change refused because the status had moved on: the question goes, the reason stays.
  const ask = asking !== null && changes.includes(asking) ? asking : null;
  if (changes.length === 0 && said === '' && failure === null) return null;

  return (
    <section className="client-section client-manage" aria-labelledby={titleId}>
      <h2 id={titleId} ref={heading} tabIndex={-1} className="client-label">
        {t('coach.manage.title')}
      </h2>
      <p className="client-sub" role="status">
        {said}
      </p>
      {status === 'invited' && <p className="client-sub">{t('coach.manage.resend')}</p>}
      {ask ? (
        <div className="client-manage-ask" role="group" aria-labelledby={askId}>
          <p id={askId}>{t(`coach.manage.ask.${ask}`, { name })}</p>
          <div className="client-manage-actions">
            <Button
              ref={keep}
              variant="secondary"
              disabled={set.isPending}
              onClick={() => {
                const was = ask;
                set.reset();
                setAsking(null);
                requestAnimationFrame(() => buttons.current.get(was)?.focus());
              }}
            >
              {t('coach.manage.keep')}
            </Button>
            <Button
              variant={ask === 'active' ? 'primary' : 'quiet'}
              loading={set.isPending}
              onClick={() => {
                const to = ask;
                // The promise, not mutate's callbacks: it settles after the refetch.
                void set.mutateAsync(to).then(
                  () => {
                    const text = t(`coach.manage.said.${to}`, { name });
                    // A withdrawn invite has no page: back to the list, which says it.
                    if (to === 'withdrawn') {
                      void navigate('/coach', { state: { said: text } });
                      return;
                    }
                    setAsking(null);
                    setSaid(text);
                    heading.current?.focus();
                  },
                  () => undefined,
                );
              }}
            >
              {t(`coach.manage.yes.${ask}`)}
            </Button>
          </div>
        </div>
      ) : (
        changes.length > 0 && (
          <div className="client-manage-actions">
            {changes.map((change) => (
              <Button
                key={change}
                ref={(el) => {
                  if (el) buttons.current.set(change, el);
                  else buttons.current.delete(change);
                }}
                variant={change === 'active' ? 'primary' : 'secondary'}
                onClick={() => {
                  set.reset();
                  setSaid('');
                  setAsking(change);
                }}
              >
                {t(`coach.manage.${change}`)}
              </Button>
            ))}
          </div>
        )
      )}
      <p className="field-error" role="alert">
        {failure}
      </p>
    </section>
  );
}
