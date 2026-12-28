import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatLocale } from '@/i18n';
import { editorItems, isStarted, nextSortOrder } from '@/shared/programme';
import {
  adherence,
  checkSupplementItem,
  sameSupplementItem,
  SUPPLEMENT_CADENCES,
  SUPPLEMENT_TIMES,
  supplementItemRowOf,
  type SupplementCadence,
  type SupplementItemDraft,
  type SupplementItemRow,
  type SupplementTime,
} from '@/shared/supplements';
import { addDays, isoWeekStart, type LocalDate } from '@/shared/time';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import {
  useAddItem,
  useEndItem,
  useReviseItem,
  type EditorProgramme,
  type EditorSupplement,
} from '../programme/data';
import { cadenceText, dayText, failureText, weekdayNames } from '../programme/format';
import { supplementTitle, useSupplementDays, useSupplements, type Supplement } from './data';

const isOneOf = <T extends string>(list: readonly T[], v: string): v is T =>
  (list as readonly string[]).includes(v);
const ignore = () => undefined;

export type SupplementContext = {
  clientId: string;
  name: string;
  clientToday: LocalDate;
  latest: LocalDate;
  editable: boolean;
  supplements: readonly EditorSupplement[];
  announce: (text: string) => void;
};

/**
 * A programme's supplements (DECISIONS 2026-12-23), under its practices: each with its amount, when
 * and how often, changed or taken out as a practice is (a started one changes from the day after
 * the latest date on earth). Added from the library with its usual amount. The live programme also
 * shows how many of this week's days each was taken; never a flag, and never in the roster.
 */
export function ProgrammeSupplements({
  programme,
  addFrom,
  ctx,
}: {
  programme: EditorProgramme;
  /** The first day of a supplement added now; null when nothing can be added. */
  addFrom: LocalDate | null;
  ctx: SupplementContext;
}) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const library = useSupplements();
  const items = editorItems(ctx.supplements, programme, ctx.latest);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const titleOf = (practiceId: string) => {
    const s = library.data?.find((x) => x.id === practiceId);
    if (s) return supplementTitle(s, i18n.language);
    // While the library loads, a neutral word, never "unknown".
    return library.isPending
      ? t('coach.supplements.programme.loadingName')
      : t('coach.programme.unknownPractice');
  };
  const canAdd = ctx.editable && addFrom !== null;
  // This week so far, from the client's Monday: "taken 5 of 7 days" on each row (live only).
  const live = programme.status === 'active' && items.length > 0;
  const days = useSupplementDays(ctx.clientId, isoWeekStart(ctx.clientToday), ctx.clientToday, live);
  const taken = new Map(
    live && days.data
      ? adherence(days.data, ctx.clientToday, i18n.language).map((a) => [a.practiceId, a])
      : [],
  );
  const takenText = (practiceId: string) => {
    if (!live || !days.data) return null;
    const a = taken.get(practiceId);
    if (!a) return t('coach.supplements.programme.notDue');
    if (a.taken === null) return t('coach.supplements.programme.takenHidden');
    // Only today so far, and not taken yet: nothing to count, never "0 of 0".
    if (a.due === 0) return t('coach.supplements.programme.takenNoneYet');
    return t('coach.supplements.programme.taken', { taken: a.taken, due: a.due });
  };
  if (items.length === 0 && !canAdd) return null;

  return (
    <section className="programme-supplements" aria-labelledby={headingId}>
      <h3 id={headingId} className="programme-supplements-title">
        <UiGlyph name="capsule" />
        {t('coach.supplements.programme.title')}
      </h3>
      {items.length === 0 ? (
        <p className="client-sub">{t('coach.supplements.programme.none')}</p>
      ) : (
        <ul className="programme-items">
          {items.map((item) => (
            <SupplementItemRowView
              key={item.id}
              item={item}
              title={titleOf(item.practiceId)}
              taken={takenText(item.practiceId)}
              programme={programme}
              library={library.data ?? []}
              ctx={ctx}
            />
          ))}
        </ul>
      )}
      {canAdd &&
        (adding ? (
          <AddSupplement
            programme={programme}
            addFrom={addFrom}
            library={library.data ?? []}
            sortOrder={nextSortOrder(items)}
            ctx={ctx}
            onDone={() => {
              setAdding(false);
              requestAnimationFrame(() => addButton.current?.focus());
            }}
          />
        ) : (
          <Button
            ref={addButton}
            variant="secondary"
            className="programme-add"
            onClick={() => {
              setAdding(true);
            }}
          >
            {t('coach.supplements.programme.add')}
          </Button>
        ))}
    </section>
  );
}

function SupplementItemRowView({
  item,
  title,
  taken,
  programme,
  library,
  ctx,
}: {
  item: EditorSupplement;
  title: string;
  /** This week's "taken 5 of 7 days", in the live programme. */
  taken: string | null;
  programme: EditorProgramme;
  library: readonly Supplement[];
  ctx: SupplementContext;
}) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const [mode, setMode] = useState<'view' | 'edit' | 'remove'>('view');
  const revise = useReviseItem(ctx.clientId);
  const end = useEndItem(ctx.clientId);
  const sent = useRef<{ key: string; id: string } | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const askId = useId();
  const started = isStarted(item, programme, ctx.latest);
  const nextDay = dayText(locale, addDays(ctx.latest, 1));
  const when = [
    i18n.language.startsWith('es') ? item.amountEs : item.amountEn,
    t(`supplements.when.${item.timeOfDay}`),
    cadenceText({ ...item, timesPerWeek: null }, t, locale),
  ];
  if (programme.status !== 'draft' && item.validFrom > ctx.clientToday)
    when.push(t('coach.programme.from', { day: dayText(locale, item.validFrom) }));
  if (item.validTo !== null) when.push(t('coach.programme.until', { day: dayText(locale, item.validTo) }));
  useEffect(() => {
    if (mode === 'remove') keepButton.current?.focus();
  }, [mode]);
  const toView = () => {
    setMode('view');
    requestAnimationFrame(() => editButton.current?.focus());
  };
  return (
    <li className="programme-item">
      <div className="programme-item-row">
        {ctx.editable && <UiGlyph name="grip" className="programme-grip programme-grip-spacer" />}
        <span className="programme-tint" data-kind="supplement" aria-hidden="true">
          <UiGlyph name="capsule" />
        </span>
        <span className="programme-item-text">
          <span className="programme-item-title">{title}</span>
          <span className="programme-item-when">{when.join(' · ')}</span>
          {taken !== null && <span className="programme-item-taken">{taken}</span>}
        </span>
        {ctx.editable && mode === 'view' && (
          <span className="programme-item-actions">
            <Button
              ref={editButton}
              variant="quiet"
              aria-label={t('coach.programme.editItem', { title })}
              onClick={() => {
                revise.reset();
                sent.current = null;
                setMode('edit');
              }}
            >
              {t('coach.programme.edit')}
            </Button>
            <Button
              variant="quiet"
              aria-label={t('coach.programme.removeItem', { title })}
              onClick={() => {
                end.reset();
                setMode('remove');
              }}
            >
              {t('coach.programme.remove')}
            </Button>
          </span>
        )}
      </div>
      {mode === 'edit' && (
        <SupplementItemForm
          initial={{
            practiceId: item.practiceId,
            amountEn: item.amountEn,
            amountEs: item.amountEs,
            cadence: item.cadence,
            days: item.daysOfWeek ?? [],
            time: item.timeOfDay,
          }}
          library={library}
          note={
            started
              ? t('coach.programme.noteStarted', { day: nextDay, name: ctx.name })
              : t('coach.programme.noteNotStarted')
          }
          saving={revise.isPending}
          failure={failureText(revise.error, t)}
          submitLabel={t('coach.programme.save')}
          onCancel={toView}
          onSubmit={(row) => {
            const key = JSON.stringify(row);
            if (sent.current?.key !== key) sent.current = { key, id: crypto.randomUUID() };
            void revise.mutateAsync({ id: item.id, newId: sent.current.id, row }).then(() => {
              ctx.announce(
                started
                  ? t('coach.programme.said.changedFrom', { title, day: nextDay })
                  : t('coach.programme.said.changed', { title }),
              );
              sent.current = null;
              setMode('view');
            }, ignore);
          }}
        />
      )}
      {mode === 'remove' && (
        <div className="programme-actions" role="group" aria-labelledby={askId}>
          <span id={askId}>
            {started
              ? t('coach.programme.removeStarted', { title, day: nextDay })
              : t('coach.programme.removeAsk', { title })}
          </span>
          <Button ref={keepButton} variant="secondary" onClick={toView} disabled={end.isPending}>
            {t('coach.programme.keep')}
          </Button>
          <Button
            variant="quiet"
            loading={end.isPending}
            onClick={() => {
              void end.mutateAsync(item.id).then(() => {
                ctx.announce(t('coach.programme.said.removed', { title }));
              }, ignore);
            }}
          >
            {t('coach.programme.removeYes')}
          </Button>
          <p className="field-error" role="alert">
            {failureText(end.error, t)}
          </p>
        </div>
      )}
    </li>
  );
}

function AddSupplement({
  programme,
  addFrom,
  library,
  sortOrder,
  ctx,
  onDone,
}: {
  programme: EditorProgramme;
  addFrom: LocalDate;
  library: readonly Supplement[];
  sortOrder: number;
  ctx: SupplementContext;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  const add = useAddItem(ctx.clientId);
  const [id] = useState(() => crypto.randomUUID());
  const revise = useRef<{ key: string; id: string } | null>(null);
  const current = library.filter((s) => s.archivedAt === null);
  if (current.length === 0)
    return (
      <p className="client-sub">
        {t('coach.supplements.programme.noLibrary')}{' '}
        <Link to="/coach/library">{t('coach.supplements.programme.toLibrary')}</Link>
      </p>
    );
  return (
    <div className="programme-adding">
      <h4 className="programme-name">{t('coach.supplements.programme.add')}</h4>
      <SupplementItemForm
        initial={{ practiceId: '', amountEn: '', amountEs: '', cadence: 'daily', days: [], time: 'morning' }}
        library={current}
        note={
          programme.status === 'draft'
            ? t('coach.programme.noteDraft', { name: ctx.name })
            : addFrom === ctx.clientToday
              ? t('coach.programme.noteToday', { name: ctx.name })
              : t('coach.programme.noteFrom', { day: dayText(locale, addFrom) })
        }
        saving={add.isPending}
        failure={failureText(add.error, t)}
        submitLabel={t('coach.programme.add')}
        onCancel={() => {
          add.reset();
          onDone();
        }}
        onSubmit={(row) => {
          const key = JSON.stringify(row);
          if (revise.current?.key !== key) revise.current = { key, id: crypto.randomUUID() };
          void add
            .mutateAsync({
              id,
              reviseId: revise.current.id,
              programmeId: programme.id,
              row,
              sortOrder,
              validFrom: addFrom,
            })
            .then(() => {
              const s = library.find((x) => x.id === row.practice_id);
              ctx.announce(
                t('coach.programme.said.added', { title: s ? supplementTitle(s, i18n.language) : '' }),
              );
              onDone();
            }, ignore);
        }}
      />
    </div>
  );
}

const ITEM_ERROR = {
  practice: 'coach.supplements.error.practice',
  amount: 'coach.supplements.error.required',
  days: 'coach.supplements.error.days',
} as const;
const AMOUNT_FIELDS = [
  { key: 'amountEn', label: 'coach.supplements.programme.amountEn', lang: 'en' },
  { key: 'amountEs', label: 'coach.supplements.programme.amountEs', lang: 'es' },
] as const;

/**
 * Which supplement, how much (the library's usual amount until changed), when and how often.
 * Choosing a supplement fills in its usual amount, so adding one is a choice and a press.
 */
function SupplementItemForm({
  initial,
  library,
  note,
  saving,
  failure,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: SupplementItemDraft;
  library: readonly Supplement[];
  note: string;
  saving: boolean;
  failure: string | null;
  submitLabel: string;
  onSubmit: (row: SupplementItemRow) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('select, input')?.focus();
  }, []);
  const errors = tried ? checkSupplementItem(draft) : {};
  const names = weekdayNames(i18n.language);
  const chosen = library.find((s) => s.id === draft.practiceId);
  const editing = initial.practiceId !== '';
  return (
    <form
      ref={form}
      className="programme-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (Object.keys(checkSupplementItem(draft)).length > 0) {
          requestAnimationFrame(() => {
            form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
          });
          return;
        }
        if (editing && sameSupplementItem(draft, initial)) {
          onCancel();
          return;
        }
        onSubmit(supplementItemRowOf(draft));
      }}
    >
      {!editing && (
        <div className="field programme-wide">
          <label htmlFor={`${id}-which`} className="field-label">
            {t('coach.supplements.programme.choose')}
          </label>
          <span className="field-select">
            <select
              id={`${id}-which`}
              className="field-input"
              value={draft.practiceId}
              aria-invalid={errors.practice ? true : undefined}
              aria-describedby={`${id}-which-error`}
              onChange={(e) => {
                const next = library.find((s) => s.id === e.target.value);
                setDraft((d) => ({
                  ...d,
                  practiceId: e.target.value,
                  amountEn: next?.amountEn ?? d.amountEn,
                  amountEs: next?.amountEs ?? d.amountEs,
                }));
              }}
            >
              <option value="">{t('coach.supplements.programme.chooseOne')}</option>
              {library.map((s) => (
                <option key={s.id} value={s.id}>
                  {supplementTitle(s, i18n.language)}
                </option>
              ))}
            </select>
            <UiGlyph name="chevron" className="field-select-glyph" />
          </span>
          <p id={`${id}-which-error`} className="field-error" role="alert">
            {errors.practice && t(ITEM_ERROR.practice)}
          </p>
        </div>
      )}
      {AMOUNT_FIELDS.map(({ key, label, lang }) => {
        const error = errors[key];
        return (
          <div key={key} className="field">
            <label htmlFor={`${id}-${key}`} className="field-label">
              {t(label)}
            </label>
            <input
              id={`${id}-${key}`}
              className="field-input"
              lang={lang}
              autoComplete="off"
              value={draft[key]}
              placeholder={chosen?.[key]}
              aria-invalid={error ? true : undefined}
              aria-describedby={`${id}-${key}-error`}
              onChange={(e) => {
                const value = e.target.value;
                setDraft((d) => ({ ...d, [key]: value }));
              }}
            />
            <p id={`${id}-${key}-error`} className="field-error" role="alert">
              {error && t(error === 'tooLong' ? 'coach.supplements.error.amountTooLong' : ITEM_ERROR.amount)}
            </p>
          </div>
        );
      })}
      <div className="field">
        <label htmlFor={`${id}-time`} className="field-label">
          {t('coach.supplements.programme.when')}
        </label>
        <span className="field-select">
          <select
            id={`${id}-time`}
            className="field-input"
            value={draft.time}
            onChange={(e) => {
              const value = e.target.value;
              if (isOneOf<SupplementTime>(SUPPLEMENT_TIMES, value)) setDraft((d) => ({ ...d, time: value }));
            }}
          >
            {SUPPLEMENT_TIMES.map((time) => (
              <option key={time} value={time}>
                {t(`supplements.when.${time}`)}
              </option>
            ))}
          </select>
          <UiGlyph name="chevron" className="field-select-glyph" />
        </span>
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
              const value = e.target.value;
              if (isOneOf<SupplementCadence>(SUPPLEMENT_CADENCES, value))
                setDraft((d) => ({ ...d, cadence: value }));
            }}
          >
            {SUPPLEMENT_CADENCES.map((c) => (
              <option key={c} value={c}>
                {t(`coach.programme.cadenceOption.${c}`)}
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
                    setDraft((d) => ({
                      ...d,
                      days: on ? d.days.filter((n) => n !== day) : [...d.days, day],
                    }));
                  }}
                />
                <span>{name}</span>
              </label>
            );
          })}
          <p id={`${id}-days-error`} className="field-error" role="alert">
            {errors.days && t(ITEM_ERROR.days)}
          </p>
        </fieldset>
      )}
      <p className="field-hint programme-wide">{note}</p>
      <p className="field-hint programme-wide">{t('coach.supplements.guidance')}</p>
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
