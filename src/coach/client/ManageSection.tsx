import { Fragment, useEffect, useId, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button } from '@/ui/Button';
import {
  changesFrom,
  landed,
  StatusFailed,
  useSetStatus,
  type ManageState,
  type StatusChange,
} from './manage';

/**
 * Pause, resume or end coaching, make the client an app member or bring them back, or withdraw an
 * invite (brief §10, "Clients"; DECISIONS 2026-12-24). Each change is asked about first; ending
 * can't be undone, so it says what follows.
 */
export function ManageSection({
  clientId,
  name,
  status,
}: {
  clientId: string;
  name: string;
  status: ManageState;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const askId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  // The change last confirmed, until it is seen to land or the coach moves on.
  const target = useRef<StatusChange | null>(null);
  const [asking, setAsking] = useState<StatusChange | null>(null);
  const [said, setSaid] = useState('');
  const set = useSetStatus(clientId);
  const navigate = useNavigate();
  const changes = changesFrom(status);
  const buttons = useRef(new Map<StatusChange, HTMLButtonElement>());
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  // After a failure. The button was disabled while sending, so focus went to the page: back to it
  // if the question still stands (to try again), else to the section. Done after the commit that
  // enables it again, as the promise can settle before that render.
  const refocus = useRef(false);
  const [, rendered] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!refocus.current || set.isPending) return;
    refocus.current = false;
    (confirm.current?.isConnected ? confirm.current : heading.current)?.focus();
  });
  // The status as the page now reads it. A change whose answer was lost but which landed (the
  // refresh shows it) is said as done; a question the status has moved past goes, and focus
  // stays in the section rather than dropping to the page.
  useEffect(() => {
    const to = target.current;
    if (to !== null && landed(to, status)) {
      target.current = null;
      set.reset();
      setAsking(null);
      setSaid(t(`coach.manage.said.${to}`, { name }));
      heading.current?.focus();
      return;
    }
    if (asking !== null && !changesFrom(status).includes(asking)) {
      if (document.activeElement === null || document.activeElement === document.body)
        heading.current?.focus();
    }
    // Only a change of status says anything here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const failure =
    set.error instanceof StatusFailed
      ? t(
          {
            network: 'coach.manage.failedNetwork',
            refused: 'coach.manage.failedRefused',
            auth: 'coach.manage.failedAuth',
            other: 'coach.manage.failedOther',
          }[set.error.reason],
          { status: t(`coach.roster.status.${status}`) },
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
      {status === 'invited' && !ask && <p className="client-sub">{t('coach.manage.resend')}</p>}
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
                target.current = null;
                set.reset();
                setAsking(null);
                requestAnimationFrame(() => buttons.current.get(was)?.focus());
              }}
            >
              {t('coach.manage.keep')}
            </Button>
            <Button
              ref={confirm}
              variant={ask === 'active' || ask === 'coaching' ? 'primary' : 'quiet'}
              loading={set.isPending}
              onClick={() => {
                const to = ask;
                target.current = to;
                // The promise, not mutate's callbacks: it settles after the refetch.
                void set.mutateAsync(to).then(
                  () => {
                    target.current = null;
                    const text = t(`coach.manage.said.${to}`, { name });
                    // A withdrawn invite has no page: back to the list, which says it (in place of
                    // this page, so Back doesn't return to it).
                    if (to === 'withdrawn') {
                      void navigate('/coach', { replace: true, state: { said: text } });
                      return;
                    }
                    setAsking(null);
                    setSaid(text);
                    heading.current?.focus();
                  },
                  () => {
                    // Focused once the page shows the failure (the button enabled again).
                    refocus.current = true;
                    rendered();
                  },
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
              <Fragment key={change}>
                {/* With three changes, ending (the one that can't be undone) starts its own row. */}
                {change === 'ended' && changes.length > 2 && (
                  <span className="client-manage-break" aria-hidden="true" />
                )}
                <Button
                  ref={(el) => {
                    if (el) buttons.current.set(change, el);
                    else buttons.current.delete(change);
                  }}
                  variant="secondary"
                  onClick={() => {
                    set.reset();
                    setSaid('');
                    setAsking(change);
                  }}
                >
                  {t(`coach.manage.${change}`)}
                </Button>
              </Fragment>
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
