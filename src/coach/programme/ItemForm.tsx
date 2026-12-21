import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CADENCES, TIMES_OF_DAY, type Cadence, type TimeOfDay } from '@/shared/cadence';
import { groupLibrary, titleIn, type Practice } from '@/shared/library';
import { checkItem, itemRowOf, sameItem, type ItemDraft, type ItemRow } from '@/shared/programme';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { weekdayNames } from './format';

const isOneOf = <T extends string>(list: readonly T[], v: string): v is T =>
  (list as readonly string[]).includes(v);

/**
 * A practice in a programme: which practice, how often (every day, weekdays, chosen days or a
 * number of times a week) and when in the day. Used to add one and to change one; `note` says
 * when the change takes effect.
 */
export function ItemForm({
  initial,
  practices,
  note,
  saving,
  failure,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: ItemDraft;
  practices: readonly Practice[];
  note: string;
  saving: boolean;
  failure: string | null;
  submitLabel: string;
  onSubmit: (row: ItemRow) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  // Opened from a button that has gone: the first field takes focus.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('select')?.focus();
  }, []);
  const errors = tried ? checkItem(draft) : {};
  const set = <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
  };
  // The practices to choose from: the current ones by type, plus the one already chosen if it has
  // since been archived (it stays until changed).
  const { groups, archived } = groupLibrary(practices, i18n.language);
  const chosenArchived = archived.find((p) => p.id === draft.practiceId);
  const names = weekdayNames(i18n.language);
  const unchanged = sameItem(draft, initial) && initial.practiceId !== '';

  return (
    <form
      ref={form}
      className="programme-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (Object.keys(checkItem(draft)).length > 0) {
          requestAnimationFrame(() => {
            form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
          });
          return;
        }
        if (unchanged) {
          onCancel();
          return;
        }
        onSubmit(itemRowOf(draft));
      }}
    >
      <div className="field programme-wide">
        <label htmlFor={`${id}-practice`} className="field-label">
          {t('coach.programme.practice')}
        </label>
        <span className="field-select">
          <select
            id={`${id}-practice`}
            className="field-input"
            value={draft.practiceId}
            aria-invalid={errors.practice ? true : undefined}
            aria-describedby={`${id}-practice-error`}
            onChange={(e) => {
              set('practiceId', e.target.value);
            }}
          >
            <option value="">{t('coach.programme.choosePractice')}</option>
            {chosenArchived && (
              <option value={chosenArchived.id}>
                {t('coach.programme.archivedPractice', { title: titleIn(chosenArchived, i18n.language) })}
              </option>
            )}
            {groups.map((g) => (
              <optgroup key={g.type} label={t(`practice.${g.type}`)}>
                {g.practices.map((p) => (
                  <option key={p.id} value={p.id}>
                    {t('coach.programme.practiceOption', {
                      title: titleIn(p, i18n.language),
                      minutes: p.durationMin,
                    })}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <UiGlyph name="chevron" className="field-select-glyph" />
        </span>
        <p id={`${id}-practice-error`} className="field-error" role="alert">
          {errors.practice && t('coach.programme.error.practice')}
        </p>
      </div>
      <div className="field">
        <label htmlFor={`${id}-cadence`} className="field-label">
          {t('coach.programme.cadence')}
        </label>
        <span className="field-select">
          <select
            id={`${id}-cadence`}
            className="field-input"
            value={draft.cadence}
            onChange={(e) => {
              if (isOneOf<Cadence>(CADENCES, e.target.value)) set('cadence', e.target.value);
            }}
          >
            {CADENCES.map((c) => (
              <option key={c} value={c}>
                {t(`coach.programme.cadenceOption.${c}`)}
              </option>
            ))}
          </select>
          <UiGlyph name="chevron" className="field-select-glyph" />
        </span>
      </div>
      <div className="field">
        <label htmlFor={`${id}-time`} className="field-label">
          {t('coach.programme.timeOfDay')}
        </label>
        <span className="field-select">
          <select
            id={`${id}-time`}
            className="field-input"
            value={draft.timeOfDay}
            onChange={(e) => {
              if (isOneOf<TimeOfDay>(TIMES_OF_DAY, e.target.value)) set('timeOfDay', e.target.value);
            }}
          >
            {TIMES_OF_DAY.map((time) => (
              <option key={time} value={time}>
                {t(`today.timeOfDay.${time}`)}
              </option>
            ))}
          </select>
          <UiGlyph name="chevron" className="field-select-glyph" />
        </span>
      </div>
      {draft.cadence === 'specific_days' && (
        <fieldset
          className="programme-days programme-wide"
          aria-describedby={`${id}-days-error`}
          aria-invalid={errors.days ? true : undefined}
        >
          <legend className="field-label">{t('coach.programme.days')}</legend>
          {names.map((name, i) => {
            const day = i + 1;
            const on = draft.days.includes(day);
            return (
              <label key={day} className="programme-day">
                <input
                  type="checkbox"
                  checked={on}
                  aria-invalid={errors.days && i === 0 ? true : undefined}
                  onChange={() => {
                    set('days', on ? draft.days.filter((n) => n !== day) : [...draft.days, day]);
                  }}
                />
                <span>{name}</span>
              </label>
            );
          })}
          <p id={`${id}-days-error`} className="field-error" role="alert">
            {errors.days && t('coach.programme.error.days')}
          </p>
        </fieldset>
      )}
      {draft.cadence === 'times_per_week' && (
        <div className="field">
          <label htmlFor={`${id}-times`} className="field-label">
            {t('coach.programme.timesPerWeek')}
          </label>
          <span className="field-select">
            <select
              id={`${id}-times`}
              className="field-input"
              value={draft.timesPerWeek}
              onChange={(e) => {
                set('timesPerWeek', Number(e.target.value));
              }}
            >
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  {t('coach.programme.timesOption', { count: n })}
                </option>
              ))}
            </select>
            <UiGlyph name="chevron" className="field-select-glyph" />
          </span>
        </div>
      )}
      <p className="field-hint programme-wide">{note}</p>
      <p className="field-error programme-wide" role="alert">
        {failure}
      </p>
      <div className="programme-actions programme-wide">
        <Button type="submit" loading={saving}>
          {submitLabel}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={saving}>
          {t('coach.programme.cancel')}
        </Button>
      </div>
    </form>
  );
}
