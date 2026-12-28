import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { checkProgramme, type ProgrammeDraft, type ProgrammeError } from '@/shared/programme';
import { addDays, type LocalDate } from '@/shared/time';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/TextField';
import { useSaveProgramme, type EditorProgramme } from './data';
import { failureText } from './format';

/** A new programme lasts eight weeks unless the coach says otherwise. */
const DEFAULT_DAYS = 55;

/**
 * A programme's title and dates. `programme` null: a new draft, from `startsOn` (the client's today
 * unless given). A live
 * programme that has started keeps its start date; it can't end before today. `onDone` gets the
 * saved title and the programme's id, or null when cancelled.
 */
export function DetailsForm({
  clientId,
  programme,
  clientToday,
  startsOn = clientToday,
  latest,
  onDone,
}: {
  clientId: string;
  programme: EditorProgramme | null;
  clientToday: LocalDate;
  /** A new draft's start unless the coach changes it (the next one follows the live one). */
  startsOn?: LocalDate;
  latest: LocalDate;
  onDone: (done: { title: string; id: string } | null) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<ProgrammeDraft>(() =>
    programme
      ? { title: programme.title, startsOn: programme.startsOn, endsOn: programme.endsOn }
      : { title: '', startsOn, endsOn: addDays(startsOn, DEFAULT_DAYS) },
  );
  const [tried, setTried] = useState(false);
  const [newId] = useState(() => crypto.randomUUID());
  const save = useSaveProgramme(clientId);
  const form = useRef<HTMLFormElement>(null);
  // Opened from a button that has gone: the title takes focus.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input')?.focus();
  }, []);
  const startLocked = programme !== null && programme.status === 'active' && programme.startsOn <= latest;
  const errors = tried ? checkProgramme(draft, programme, latest, clientToday) : {};
  const message = (e: ProgrammeError | undefined) => (e ? t(`coach.programme.error.${e}`) : undefined);

  return (
    <form
      ref={form}
      className="programme-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (Object.keys(checkProgramme(draft, programme, latest, clientToday)).length > 0) {
          requestAnimationFrame(() => {
            form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
          });
          return;
        }
        const title = draft.title.trim();
        // The promise settles after the refetch, even once a new draft has replaced this form.
        void save
          .mutateAsync({
            id: programme?.id ?? newId,
            isNew: programme === null,
            details: { title, starts_on: draft.startsOn, ends_on: draft.endsOn },
            ...(programme && {
              before: { title: programme.title, starts_on: programme.startsOn, ends_on: programme.endsOn },
            }),
          })
          .then(
            () => {
              onDone({ title, id: programme?.id ?? newId });
            },
            () => undefined,
          );
      }}
    >
      <div className="programme-wide">
        <TextField
          label={t('coach.programme.titleLabel')}
          value={draft.title}
          autoComplete="off"
          error={message(errors.title)}
          onChange={(e) => {
            setDraft((d) => ({ ...d, title: e.target.value }));
          }}
        />
      </div>
      <TextField
        label={t('coach.programme.startsOn')}
        type="date"
        value={draft.startsOn}
        readOnly={startLocked}
        hint={startLocked ? t('coach.programme.startLocked') : undefined}
        error={message(errors.startsOn)}
        onChange={(e) => {
          setDraft((d) => ({ ...d, startsOn: e.target.value }));
        }}
      />
      <TextField
        label={t('coach.programme.endsOn')}
        type="date"
        value={draft.endsOn}
        error={message(errors.endsOn)}
        onChange={(e) => {
          setDraft((d) => ({ ...d, endsOn: e.target.value }));
        }}
      />
      <p className="field-error programme-wide" role="alert">
        {failureText(save.error, t)}
      </p>
      <div className="programme-actions programme-wide">
        <Button type="submit" loading={save.isPending}>
          {programme ? t('coach.programme.save') : t('coach.programme.create')}
        </Button>
        <Button
          variant="secondary"
          disabled={save.isPending}
          onClick={() => {
            onDone(null);
          }}
        >
          {t('coach.programme.cancel')}
        </Button>
      </div>
    </form>
  );
}
