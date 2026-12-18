import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import {
  checkDraft,
  draftOf,
  emptyDraft,
  INSTRUCTIONS_MAX,
  MEDIA_URL_MAX,
  rowOf,
  TITLE_MAX,
  titleIn,
  type DraftError,
  type DraftField,
  type Practice,
  type PracticeDraft,
} from '@/shared/library';
import { PRACTICE_TYPES, isPracticeType } from '@/shared/practice';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { TextField } from '@/ui/TextField';
import { LibraryFailed, useArchivePractice, useDeletePractice, usePractices, useSavePractice } from './data';
import type { LibraryNotice } from './Library';

const BACK = '/coach/library';

/**
 * Adds a practice (`/coach/library/new`, optionally from a template) or edits one: its type and
 * length, its title and instructions in English and Spanish, a link, and whether it is a template.
 * A practice a started programme uses keeps its type and length (the database refuses a change).
 */
export function PracticeEditor() {
  const { practiceId } = useParams();
  const { t } = useTranslation();
  const practices = usePractices();
  const isNew = practiceId === undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [practiceId, practices.isPending]);

  let title = t(isNew ? 'coach.library.newTitle' : 'coach.library.editTitle');
  let body: ReactNode;
  if (practices.isPending)
    body =
      practices.fetchStatus === 'paused' ? (
        <EmptyState title={t('coach.library.offlineTitle')} body={t('coach.library.offlineBody')} />
      ) : (
        <Skeleton lines={4} label={t('coach.library.loading')} />
      );
  else if (practices.isError)
    body = (
      <ErrorState
        title={t('coach.library.errorTitle')}
        body={t('coach.library.errorBody')}
        retryLabel={t('coach.retry')}
        onRetry={() => void practices.refetch()}
      />
    );
  else {
    const practice = isNew ? null : practices.data.find((p) => p.id === practiceId);
    if (practice === undefined) {
      title = t('coach.library.notFoundTitle');
      body = <EmptyState title={t('coach.library.notFoundBody')} />;
    } else {
      const templates = practices.data.filter((p) => p.isTemplate && p.archivedAt === null);
      // Keyed by practice, so moving between practices starts a fresh form.
      body = <PracticeForm key={practiceId ?? 'new'} practice={practice} templates={templates} />;
    }
  }

  return (
    <main className="coach-main library-editor">
      <Link to={BACK} className="client-back">
        {t('coach.library.back')}
      </Link>
      <h1 ref={heading} tabIndex={-1} className="font-display text-title">
        {title}
      </h1>
      {body}
    </main>
  );
}

function PracticeForm({ practice, templates }: { practice: Practice | null; templates: Practice[] }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const save = useSavePractice();
  const [draft, setDraft] = useState<PracticeDraft>(() => (practice ? draftOf(practice) : emptyDraft()));
  // Problems show once the coach has tried to save, then follow their typing.
  const [tried, setTried] = useState(false);
  const errors = tried ? checkDraft(draft) : {};
  const typeId = useId();
  const templateId = useId();
  const firstInvalid = useRef<HTMLFormElement>(null);
  const locked = practice?.inUse ?? false;

  const set = <K extends keyof PracticeDraft>(field: K, value: PracticeDraft[K]) => {
    setDraft((d) => ({ ...d, [field]: value }));
    save.reset();
  };
  const message = (field: DraftField) => {
    const e: DraftError | undefined = errors[field];
    if (e === undefined) return undefined;
    return t(`coach.library.error.${e}`, {
      max: field.startsWith('title')
        ? TITLE_MAX
        : field.startsWith('instructions')
          ? INSTRUCTIONS_MAX
          : MEDIA_URL_MAX,
    });
  };
  const back = (notice: LibraryNotice) => void navigate(BACK, { state: notice });

  return (
    <>
      <form
        ref={firstInvalid}
        className="library-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          const row = rowOf(draft);
          if (row === null) {
            // Focus the first field with a problem, once React has rendered the messages.
            requestAnimationFrame(() => {
              firstInvalid.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
            });
            return;
          }
          save.mutate(
            { id: practice?.id ?? null, row },
            {
              onSuccess: () => {
                back({
                  notice: 'saved',
                  title: titleIn({ titleEn: row.title_en, titleEs: row.title_es }, i18n.language),
                });
              },
            },
          );
        }}
      >
        {practice === null && templates.length > 0 && (
          <div className="field library-wide">
            <label htmlFor={templateId} className="field-label">
              {t('coach.library.fromTemplate')}
            </label>
            <span className="field-select">
              <select
                id={templateId}
                className="field-input"
                defaultValue=""
                onChange={(e) => {
                  const from = templates.find((p) => p.id === e.target.value);
                  setDraft(from ? draftOf(from, { copy: true }) : emptyDraft());
                  setTried(false);
                  save.reset();
                }}
              >
                <option value="">{t('coach.library.noTemplate')}</option>
                {templates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {titleIn(p, i18n.language)}
                  </option>
                ))}
              </select>
              <UiGlyph name="chevron" className="field-select-glyph" />
            </span>
          </div>
        )}
        <div className="field">
          <label htmlFor={typeId} className="field-label">
            {t('coach.library.type')}
          </label>
          <span className="field-select">
            <select
              id={typeId}
              className="field-input"
              value={draft.type}
              disabled={locked}
              aria-describedby={locked ? `${typeId}-locked` : undefined}
              onChange={(e) => {
                if (isPracticeType(e.target.value)) set('type', e.target.value);
              }}
            >
              {PRACTICE_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`practice.${type}`)}
                </option>
              ))}
            </select>
            <UiGlyph name="chevron" className="field-select-glyph" />
          </span>
        </div>
        <TextField
          label={t('coach.library.duration')}
          inputMode="numeric"
          value={draft.duration}
          readOnly={locked}
          aria-describedby={locked ? `${typeId}-locked` : undefined}
          hint={t('coach.library.durationHint')}
          error={message('duration')}
          onChange={(e) => {
            set('duration', e.target.value);
          }}
        />
        {locked && (
          <p id={`${typeId}-locked`} className="field-hint library-wide">
            {t('coach.library.locked')}
          </p>
        )}
        <Language
          lang="en"
          heading="English"
          title={draft.titleEn}
          instructions={draft.instructionsEn}
          titleError={message('titleEn')}
          instructionsError={message('instructionsEn')}
          onTitle={(v) => {
            set('titleEn', v);
          }}
          onInstructions={(v) => {
            set('instructionsEn', v);
          }}
        />
        <Language
          lang="es"
          heading="Español"
          title={draft.titleEs}
          instructions={draft.instructionsEs}
          titleError={message('titleEs')}
          instructionsError={message('instructionsEs')}
          onTitle={(v) => {
            set('titleEs', v);
          }}
          onInstructions={(v) => {
            set('instructionsEs', v);
          }}
        />
        <div className="library-wide">
          <TextField
            label={t('coach.library.media')}
            type="url"
            inputMode="url"
            autoComplete="off"
            value={draft.mediaUrl}
            hint={t('coach.library.mediaHint')}
            error={message('mediaUrl')}
            onChange={(e) => {
              set('mediaUrl', e.target.value);
            }}
          />
        </div>
        <label className="me-switch library-wide">
          <input
            type="checkbox"
            checked={draft.isTemplate}
            onChange={(e) => {
              set('isTemplate', e.target.checked);
            }}
          />
          <span>{t('coach.library.isTemplate')}</span>
        </label>
        <div className="library-actions library-wide">
          <Button type="submit" loading={save.isPending}>
            {t('coach.library.save')}
          </Button>
          <span role="alert" className="client-points-alert">
            {save.isError &&
              t(
                save.error instanceof LibraryFailed && save.error.reason === 'inUse'
                  ? 'coach.library.saveInUse'
                  : 'coach.library.saveFailed',
              )}
          </span>
        </div>
      </form>
      {practice !== null && <Lifecycle practice={practice} onDone={back} />}
    </>
  );
}

function Language({
  lang,
  heading,
  title,
  instructions,
  titleError,
  instructionsError,
  onTitle,
  onInstructions,
}: {
  lang: 'en' | 'es';
  heading: string;
  title: string;
  instructions: string;
  titleError: string | undefined;
  instructionsError: string | undefined;
  onTitle: (v: string) => void;
  onInstructions: (v: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const textId = useId();
  return (
    <fieldset className="library-language" lang={lang}>
      <legend className="client-label">{heading}</legend>
      <TextField
        label={t('coach.library.titleField')}
        value={title}
        error={titleError}
        autoComplete="off"
        onChange={(e) => {
          onTitle(e.target.value);
        }}
        id={id}
      />
      <div className="field">
        <label htmlFor={textId} className="field-label">
          {t('coach.library.instructions')}
        </label>
        <textarea
          id={textId}
          className="field-input library-instructions"
          rows={6}
          value={instructions}
          aria-invalid={instructionsError ? true : undefined}
          aria-describedby={`${textId}-error`}
          onChange={(e) => {
            onInstructions(e.target.value);
          }}
        />
        <p id={`${textId}-error`} className="field-error" role="alert">
          {instructionsError}
        </p>
      </div>
    </fieldset>
  );
}

/** Archive or restore; delete only a practice no programme has used. */
function Lifecycle({ practice, onDone }: { practice: Practice; onDone: (n: LibraryNotice) => void }) {
  const { t, i18n } = useTranslation();
  const archive = useArchivePractice();
  const remove = useDeletePractice();
  const [confirming, setConfirming] = useState(false);
  const titleId = useId();
  const askId = useId();
  const keep = useRef<HTMLButtonElement>(null);
  const del = useRef<HTMLButtonElement>(null);
  const swapped = useRef(false);
  useEffect(() => {
    if (!swapped.current) return;
    (confirming ? keep : del).current?.focus();
  }, [confirming]);
  const name = titleIn(practice, i18n.language);
  const archived = practice.archivedAt !== null;
  const ask = (next: boolean) => {
    swapped.current = true;
    setConfirming(next);
    remove.reset();
  };
  return (
    <section className="library-lifecycle" aria-labelledby={titleId}>
      <h2 id={titleId} className="client-label">
        {t(archived ? 'coach.library.archivedTitle' : 'coach.library.archiveTitle')}
      </h2>
      <p className="client-sub">{t(archived ? 'coach.library.restoreBody' : 'coach.library.archiveBody')}</p>
      <div className="library-actions">
        <Button
          variant="secondary"
          loading={archive.isPending}
          disabled={remove.isPending}
          onClick={() => {
            archive.mutate(
              { id: practice.id, archive: !archived },
              {
                onSuccess: () => {
                  onDone({ notice: archived ? 'restored' : 'archived', title: name });
                },
              },
            );
          }}
        >
          {t(archived ? 'coach.library.restore' : 'coach.library.archive')}
        </Button>
        {!practice.used && !confirming && (
          <Button
            ref={del}
            variant="quiet"
            onClick={() => {
              ask(true);
            }}
          >
            {t('coach.library.delete')}
          </Button>
        )}
        {!practice.used && confirming && (
          <span className="library-actions" role="group" aria-labelledby={askId}>
            <span id={askId}>{t('coach.library.deleteAsk')}</span>
            <Button
              variant="quiet"
              loading={remove.isPending}
              onClick={() => {
                remove.mutate(practice.id, {
                  onSuccess: () => {
                    onDone({ notice: 'deleted', title: name });
                  },
                });
              }}
            >
              {t('coach.library.deleteYes')}
            </Button>
            <Button
              ref={keep}
              variant="quiet"
              disabled={remove.isPending}
              onClick={() => {
                ask(false);
              }}
            >
              {t('coach.library.deleteNo')}
            </Button>
          </span>
        )}
      </div>
      <span role="alert" className="client-points-alert">
        {archive.isError && t(archived ? 'coach.library.restoreFailed' : 'coach.library.archiveFailed')}
        {remove.isError &&
          t(
            remove.error instanceof LibraryFailed && remove.error.reason === 'used'
              ? 'coach.library.deleteUsed'
              : 'coach.library.deleteFailed',
          )}
      </span>
    </section>
  );
}
