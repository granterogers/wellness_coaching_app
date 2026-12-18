import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import type { LinkStatus } from '@/shared/flags';
import { PAUSE_DAYS_RANGE, WEEKLY_TARGET_RANGE, type GameSettings, type StreakMode } from '@/shared/points';
import { progressOf, type Progress } from '@/shared/progress';
import type { LocalDate } from '@/shared/time';
import { Button } from '@/ui/Button';
import { Segmented } from '@/ui/Segmented';
import { Skeleton } from '@/ui/States';
import {
  useCoachGameSettings,
  useCoachHistory,
  useSaveGameSettings,
  type SaveSettingsResult,
  type StreakChoice,
} from './points';

const MODES: readonly StreakMode[] = ['weekly', 'protected', 'daily', 'none'];
const range = (r: { min: number; max: number }) =>
  Array.from({ length: r.max - r.min + 1 }, (_, i) => r.min + i);
const choiceOf = (s: GameSettings): StreakChoice => ({
  mode: s.streak,
  target: s.weeklyTarget,
  pauses: s.pauseDays,
});

/**
 * The client's points, level and streak as they see them, and the streak the coach sets for them
 * (DECISIONS 2026-12-17). Settings change only while coaching is open (active or paused); figures
 * show while the coach may read the client's practice. With neither, there's no section.
 */
export function PointsSection({
  clientId,
  status,
  startedOn,
  today,
  seesLogs,
}: {
  clientId: string;
  status: LinkStatus;
  startedOn: LocalDate | null;
  today: LocalDate;
  seesLogs: boolean;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const editable = status === 'active' || status === 'paused';
  // A start after today (the client's zone moved west since) has nothing to score yet.
  const figures = seesLogs && startedOn !== null && startedOn <= today;
  const settings = useCoachGameSettings(clientId, editable || figures, status === 'ended');
  const history = useCoachHistory(clientId, startedOn, today, figures);
  const save = useSaveGameSettings(clientId);
  // The coach's unsaved choice; null shows what's stored.
  const [draft, setDraft] = useState<StreakChoice | null>(null);
  // The button is disabled once saved (nothing left to change), so focus goes to the answer.
  const answer = useRef<HTMLDivElement>(null);
  // Keyed per answer, so the same answer twice is announced twice.
  const [result, setResult] = useState<{ value: SaveSettingsResult; n: number } | null>(null);
  if (!editable && !figures) return null;
  const failed = (settings.isError && !settings.data) || (figures && history.isError);
  const progress =
    settings.data && history.data && startedOn !== null
      ? progressOf(history.data.days, history.data.reflectionWeeks, startedOn, today, settings.data)
      : null;
  const loading = !failed && (!settings.data || (figures && !progress));
  const stored = settings.data ? choiceOf(settings.data) : null;
  const choice = draft ?? stored;
  // Only what shows for the chosen type counts as changed; the rest keeps what's stored.
  const sent =
    choice && stored
      ? {
          mode: choice.mode,
          target: choice.mode === 'weekly' ? choice.target : stored.target,
          pauses: choice.mode === 'protected' ? choice.pauses : stored.pauses,
        }
      : null;
  const changed =
    sent !== null &&
    stored !== null &&
    (sent.mode !== stored.mode || sent.target !== stored.target || sent.pauses !== stored.pauses);
  const edit = (next: Partial<StreakChoice>) => {
    if (!choice) return;
    setDraft({ ...choice, ...next });
    setResult(null);
  };
  return (
    <section className="client-section client-points" aria-labelledby={titleId}>
      <h2 id={titleId} className="client-label">
        {t('coach.points.title')}
      </h2>
      <p className="client-sub">{figures ? t('coach.points.sub') : t('coach.points.subPrivate')}</p>
      {progress && settings.data && (
        <Facts progress={progress} mode={settings.data.streak} ended={status === 'ended'} />
      )}
      {failed && (
        <div className="client-points-error">
          <p className="client-sub">{t('coach.points.loadFailed')}</p>
          <Button
            variant="quiet"
            onClick={() => {
              void settings.refetch();
              if (figures) void history.refetch();
            }}
          >
            {t('coach.retry')}
          </Button>
        </div>
      )}
      {loading && <Skeleton lines={2} label={t('coach.points.loading')} />}
      {editable && choice && sent && (
        <form
          className="client-points-form"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(sent, {
              onSuccess: (value) => {
                if (value === 'saved') setDraft(null);
                setResult((r) => ({ value, n: (r?.n ?? 0) + 1 }));
                answer.current?.focus();
              },
            });
          }}
        >
          {/* Nothing changes while a save is on its way. */}
          <fieldset className="client-points-fields" disabled={save.isPending}>
            <ModeChoice
              value={choice.mode}
              onChange={(mode) => {
                edit({ mode });
              }}
            />
            {choice.mode === 'weekly' && (
              <NumberChoice
                label={t('coach.points.targetLabel')}
                values={range(WEEKLY_TARGET_RANGE)}
                value={choice.target}
                onChange={(target) => {
                  edit({ target });
                }}
              />
            )}
            {choice.mode === 'protected' && (
              <NumberChoice
                label={t('coach.points.pausesLabel')}
                values={range(PAUSE_DAYS_RANGE)}
                value={choice.pauses}
                onChange={(pauses) => {
                  edit({ pauses });
                }}
              />
            )}
          </fieldset>
          <div className="client-points-actions" ref={answer} tabIndex={-1}>
            <Button type="submit" variant="secondary" loading={save.isPending} disabled={!changed}>
              {t('coach.points.save')}
            </Button>
            {/* Both always in the page, so each answer is announced, next to the button it answers. */}
            <p role="status" className="client-sub">
              {result?.value === 'saved' && <span key={result.n}>{t('coach.points.saved')}</span>}
            </p>
            <p role="alert" className="client-points-alert">
              {result && result.value !== 'saved' && (
                <span key={result.n}>{t(`coach.points.${result.value}`)}</span>
              )}
            </p>
          </div>
        </form>
      )}
    </section>
  );
}

function Facts({ progress, mode, ended }: { progress: Progress; mode: StreakMode; ended: boolean }) {
  const { t, i18n } = useTranslation();
  const s = progress.streak;
  const unit = s?.mode === 'weekly' ? 'weeks' : 'days';
  return (
    <dl className="client-dl">
      <div>
        <dt>{t('coach.points.level')}</dt>
        <dd>{progress.level.level}</dd>
      </div>
      <div>
        <dt>{t('coach.points.points')}</dt>
        <dd>{new Intl.NumberFormat(formatLocale(i18n.language)).format(progress.points)}</dd>
      </div>
      <div>
        <dt>{ended ? t('coach.points.streakEnded') : t('coach.points.streak')}</dt>
        <dd>{s ? t(`coach.points.${unit}`, { count: s.current }) : t('coach.points.off')}</dd>
      </div>
      {s && (
        <div>
          <dt>{t('coach.points.best')}</dt>
          <dd>{t(`coach.points.${unit}`, { count: s.best })}</dd>
        </div>
      )}
      {/* An ended link has no form, so the type its figures were counted by is said here. */}
      {ended && (
        <div>
          <dt>{t('coach.points.modeLabel')}</dt>
          <dd>{t(`coach.points.mode.${mode}`)}</dd>
        </div>
      )}
    </dl>
  );
}

/** The four streak types as a list, each with what it means, so nothing is squeezed on a phone. */
function ModeChoice({ value, onChange }: { value: StreakMode; onChange: (mode: StreakMode) => void }) {
  const { t } = useTranslation();
  const name = useId();
  return (
    <fieldset className="choice-list">
      <legend className="field-label client-points-legend">{t('coach.points.modeLabel')}</legend>
      {MODES.map((m) => (
        <label key={m} className="choice">
          <input
            type="radio"
            className="choice-input"
            name={name}
            value={m}
            checked={m === value}
            aria-labelledby={`${name}-${m}`}
            aria-describedby={`${name}-${m}-help`}
            onChange={() => {
              onChange(m);
            }}
          />
          <span className="choice-text">
            <span id={`${name}-${m}`} className="choice-name">
              {t(`coach.points.mode.${m}`)}
            </span>
            <span id={`${name}-${m}-help`} className="choice-help">
              {t(`coach.points.modeHelp.${m}`)}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function NumberChoice({
  label,
  values,
  value,
  onChange,
}: {
  label: string;
  values: number[];
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="field">
      <span className="field-label client-points-legend" aria-hidden="true">
        {label}
      </span>
      <Segmented
        label={label}
        options={values.map((v) => ({ value: String(v), label: String(v) }))}
        value={String(value)}
        onChange={(v) => {
          onChange(Number(v));
        }}
        segmentClassName="segment client-points-number"
      />
    </div>
  );
}
