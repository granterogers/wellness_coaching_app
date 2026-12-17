import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PAUSE_DAYS_RANGE, WEEKLY_TARGET_RANGE, type GameSettings, type StreakMode } from '@/shared/points';
import type { Progress } from '@/shared/progress';
import type { LinkStatus } from '@/shared/flags';
import type { LocalDate } from '@/shared/time';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { Segmented } from '@/ui/Segmented';
import { useCoachPoints, useSaveGameSettings, type SaveSettingsResult } from './points';

const MODES: readonly StreakMode[] = ['weekly', 'protected', 'daily', 'none'];
const range = (r: { min: number; max: number }) =>
  Array.from({ length: r.max - r.min + 1 }, (_, i) => r.min + i);

/**
 * The client's points, level and streak as they see them, and the streak the coach sets for them
 * (DECISIONS 2026-12-17). Settings change only while coaching is open (active or paused).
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
  const points = useCoachPoints(clientId, startedOn, today, seesLogs);
  const editable = status === 'active' || status === 'paused';
  // Here, not in the form: the form starts afresh once the saved settings are read back.
  const [result, setResult] = useState<{ value: SaveSettingsResult; n: number } | null>(null);
  return (
    <section className="client-section client-points" aria-labelledby="points-title">
      <h2 id="points-title" className="client-label">
        {t('coach.points.title')}
      </h2>
      {points.isError ? (
        <p className="client-sub">{t('coach.points.loadFailed')}</p>
      ) : !points.data ? (
        <p className="client-sub">{t('coach.client.loading')}</p>
      ) : (
        <>
          {points.data.progress && <Facts progress={points.data.progress} />}
          {editable && (
            <SettingsForm
              // A fresh form whenever the stored settings change (after a save, or elsewhere).
              key={JSON.stringify(points.data.settings)}
              clientId={clientId}
              stored={points.data.settings}
              onResult={(value) => {
                setResult((r) => ({ value, n: (r?.n ?? 0) + 1 }));
              }}
            />
          )}
        </>
      )}
      {/* Kept in the page, and keyed per answer, so each one is announced. */}
      {editable && (
        <p role="status" className="client-sub">
          {result && <span key={result.n}>{t(`coach.points.${result.value}`)}</span>}
        </p>
      )}
    </section>
  );
}

function Facts({ progress }: { progress: Progress }) {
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
        <dd>{new Intl.NumberFormat(i18n.language).format(progress.points)}</dd>
      </div>
      <div>
        <dt>{t('coach.points.streak')}</dt>
        <dd>{s ? t(`coach.points.${unit}`, { count: s.current }) : t('coach.points.off')}</dd>
      </div>
      {s && (
        <div>
          <dt>{t('coach.points.best')}</dt>
          <dd>{t(`coach.points.${unit}`, { count: s.best })}</dd>
        </div>
      )}
    </dl>
  );
}

function SettingsForm({
  clientId,
  stored,
  onResult,
}: {
  clientId: string;
  stored: GameSettings;
  onResult: (result: SaveSettingsResult) => void;
}) {
  const { t } = useTranslation();
  const save = useSaveGameSettings(clientId);
  const [mode, setMode] = useState<StreakMode>(stored.streak);
  const [target, setTarget] = useState(stored.weeklyTarget);
  const [pauses, setPauses] = useState(stored.pauseDays);
  const targetId = useId();
  const pausesId = useId();
  const changed = mode !== stored.streak || target !== stored.weeklyTarget || pauses !== stored.pauseDays;
  return (
    <form
      className="client-points-form"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ mode, target, pauses }, { onSuccess: onResult });
      }}
    >
      <div className="field">
        <span className="field-label" aria-hidden="true">
          {t('coach.points.modeLabel')}
        </span>
        <Segmented<StreakMode>
          label={t('coach.points.modeLabel')}
          options={MODES.map((m) => ({ value: m, label: t(`coach.points.mode.${m}`) }))}
          value={mode}
          onChange={setMode}
        />
        <p className="field-help">{t(`coach.points.modeHelp.${mode}`)}</p>
      </div>
      {mode === 'weekly' && (
        <NumberSelect
          id={targetId}
          label={t('coach.points.targetLabel')}
          values={range(WEEKLY_TARGET_RANGE)}
          value={target}
          onChange={setTarget}
        />
      )}
      {mode === 'protected' && (
        <NumberSelect
          id={pausesId}
          label={t('coach.points.pausesLabel')}
          values={range(PAUSE_DAYS_RANGE)}
          value={pauses}
          onChange={setPauses}
        />
      )}
      <Button type="submit" variant="secondary" loading={save.isPending} disabled={!changed}>
        {t('coach.points.save')}
      </Button>
    </form>
  );
}

function NumberSelect({
  id,
  label,
  values,
  value,
  onChange,
}: {
  id: string;
  label: string;
  values: number[];
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <span className="field-select">
        <select
          id={id}
          className="field-input"
          value={value}
          onChange={(e) => {
            onChange(Number(e.target.value));
          }}
        >
          {values.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <UiGlyph name="chevron" className="field-select-glyph" />
      </span>
    </div>
  );
}
