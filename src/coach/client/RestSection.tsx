import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/ui/Button';
import { Segmented } from '@/ui/Segmented';
import { Skeleton } from '@/ui/States';
import { REST_DAYS_RANGE, useRestAllowance, useSaveRestAllowance, type SaveRestResult } from './rest';

const DAYS = Array.from(
  { length: REST_DAYS_RANGE.max - REST_DAYS_RANGE.min + 1 },
  (_, i) => REST_DAYS_RANGE.min + i,
);

/**
 * How many days a week the client may mark as rest (brief §10; a rest day is never missed). The
 * coach changes it while coaching is open (active or paused, an app member too); otherwise there's
 * no section.
 */
export function RestSection({ clientId, name, open }: { clientId: string; name: string; open: boolean }) {
  const { t } = useTranslation();
  const titleId = useId();
  const helpId = useId();
  const allowance = useRestAllowance(clientId, open);
  const save = useSaveRestAllowance(clientId);
  // The coach's unsaved choice; null shows what's stored.
  const [draft, setDraft] = useState<number | null>(null);
  // The button is disabled once saved (nothing left to change), so focus goes to the answer.
  const answer = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Keyed per answer, so the same answer twice is announced twice.
  const [result, setResult] = useState<{ value: SaveRestResult; n: number } | null>(null);
  if (!open) return null;
  const stored = allowance.data;
  const choice = draft ?? stored;
  const changed = choice !== undefined && stored !== undefined && choice !== stored;
  return (
    <section className="client-section client-rest" aria-labelledby={titleId}>
      <h2 id={titleId} ref={heading} tabIndex={-1} className="client-label">
        {t('coach.rest.title')}
      </h2>
      <p id={helpId} className="client-sub">
        {t('coach.rest.help', { name })}
      </p>
      {allowance.isError && stored === undefined ? (
        <div className="client-points-error">
          <p className="client-sub">{t('coach.rest.loadFailed')}</p>
          <Button
            variant="quiet"
            onClick={() =>
              void allowance.refetch().then((r) => {
                // The button goes with the error: focus goes to the section.
                if (r.isSuccess) heading.current?.focus();
              })
            }
          >
            {t('coach.retry')}
          </Button>
        </div>
      ) : choice === undefined ? (
        <Skeleton lines={1} label={t('coach.rest.loading')} />
      ) : (
        <form
          className="client-rest-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!changed) return;
            save.mutate(choice, {
              onSuccess: (value) => {
                if (value === 'saved') setDraft(null);
                setResult((r) => ({ value, n: (r?.n ?? 0) + 1 }));
                answer.current?.focus();
              },
            });
          }}
        >
          {/* Nothing changes while a save is on its way. */}
          <fieldset className="client-rest-fields" disabled={save.isPending} aria-describedby={helpId}>
            <span className="field-label client-points-legend" aria-hidden="true">
              {t('coach.rest.label')}
            </span>
            <Segmented
              label={t('coach.rest.label')}
              options={DAYS.map((d) => ({ value: String(d), label: String(d) }))}
              value={String(choice)}
              onChange={(v) => {
                setDraft(Number(v));
                setResult(null);
              }}
              segmentClassName="segment client-points-number"
            />
          </fieldset>
          <div className="client-points-actions" ref={answer} tabIndex={-1}>
            <Button type="submit" variant="secondary" loading={save.isPending} disabled={!changed}>
              {t('coach.rest.save')}
            </Button>
            {/* Both always in the page, so each answer is announced, next to the button it answers. */}
            <p role="status" className="client-sub">
              {result?.value === 'saved' && (
                <span key={result.n}>{t('coach.rest.saved', { count: stored ?? 0, name })}</span>
              )}
            </p>
            <p role="alert" className="client-points-alert">
              {result && result.value !== 'saved' && (
                <span key={result.n}>{t(`coach.rest.${result.value}`)}</span>
              )}
            </p>
          </div>
        </form>
      )}
    </section>
  );
}
