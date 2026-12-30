import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { localUserId } from '@/adapters/auth';
import {
  BENEFITS_MAX,
  checkDraft,
  draftOf,
  emptyDraft,
  INSTRUCTIONS_MAX,
  MEDIA_URL_MAX,
  rowOf,
  sameDraft,
  STUDY_TITLE_MAX,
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
import {
  LibraryFailed,
  useArchivePractice,
  useDeletePractice,
  usePractices,
  useSavePractice,
  type NewRecording,
  type NewVideo,
} from './data';
import { GuideFields } from './GuideFields';
import { starterByKey, starterDraft } from './starter';
import { useGrow } from './grow';
import type { LibraryNotice } from './Library';

const BACK = '/coach/library';

/** A failed save, by what the page knows of why. */
const SAVE_FAILED = {
  inUse: 'coach.library.saveInUse',
  network: 'coach.library.saveFailed',
  used: 'coach.library.saveRefused',
  upload: 'coach.library.saveUpload',
  videoUpload: 'coach.library.saveVideoUpload',
  room: 'coach.library.saveRoom',
  recordingRoom: 'coach.library.saveRecordingRoom',
  videoLate: 'coach.library.saveVideoLate',
} as const;

/**
 * Adds a practice (`/coach/library/new`, optionally from a template) or edits one: its type and
 * length, its title and instructions in English and Spanish, a link, and whether it is a template.
 * A practice a started programme uses keeps its type and length (the database refuses a change).
 */
export function PracticeEditor() {
  const { practiceId } = useParams();
  const [search] = useSearchParams();
  // A technique from the starter set, opened to be checked and saved as the coach's own.
  const starter = practiceId === undefined ? starterByKey(search.get('starter')) : undefined;
  const { t } = useTranslation();
  const practices = usePractices();
  const isNew = practiceId === undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  // On arrival, and whenever the page's state swaps (a retry's button goes with the error).
  useEffect(() => {
    heading.current?.focus();
  }, [practiceId, practices.status]);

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
      body = (
        <>
          <PracticeForm
            key={practiceId ?? `new-${starter?.key ?? ''}`}
            practice={practice}
            templates={templates}
            start={starter ? starterDraft(starter) : null}
          />
        </>
      );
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

function PracticeForm({
  practice,
  templates,
  start = null,
}: {
  practice: Practice | null;
  templates: Practice[];
  /** Where a new practice starts (a starter technique), instead of blank. */
  start?: PracticeDraft | null;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const save = useSavePractice();
  // What the form started from: the practice, a blank draft, or the template last chosen.
  const [base, setBase] = useState<PracticeDraft>(() =>
    practice ? draftOf(practice) : (start ?? emptyDraft()),
  );
  const [typed, setDraft] = useState<PracticeDraft>(base);
  // A new practice's id, made here and kept while the form is open (see useSavePractice).
  const [newId] = useState(() => crypto.randomUUID());
  // Problems show once the coach has tried to save, then follow their typing.
  const [tried, setTried] = useState(false);
  const [template, setTemplate] = useState('');
  const [replacing, setReplacing] = useState<string | null>(null);
  // A recording chosen here, sent with the next save (its path made once, so a retry lands on it).
  const [recording, setRecording] = useState<NewRecording | null>(null);
  // A chosen file still being checked (that it is audio): saving waits until it is taken or refused.
  const [checking, setChecking] = useState(false);
  // The recording the form opened with: removed once a save that no longer names it is kept, even
  // if a lost answer meanwhile changed what the library reads.
  const [opened] = useState(() => practice?.audioPath ?? null);
  // New files a save whose answer was lost may have named: removed by the next kept save that doesn't.
  const [maybe, setMaybe] = useState<string[]>([]);
  // The same for the demo video (DECISIONS 2026-12-29): a new clip, made smaller on the device and
  // sent with the next save; whether one is still being made; the one the form opened with; and
  // new ones a lost answer may have named.
  const [video, setVideo] = useState<NewVideo | null>(null);
  const [encoding, setEncoding] = useState(false);
  // A recording made in the browser (DECISIONS 2026-12-30), under way or waiting to be kept: Save
  // waits for it as for a clip being made smaller.
  const [recorderBusy, setRecorderBusy] = useState(false);
  const waiting = encoding || recorderBusy;
  const [openedVideo] = useState(() => practice?.videoPath ?? null);
  const [maybeVideos, setMaybeVideos] = useState<string[]>([]);
  const typeId = useId();
  const templateId = useId();
  const replaceId = useId();
  const form = useRef<HTMLFormElement>(null);
  const keepMine = useRef<HTMLButtonElement>(null);
  const templateSelect = useRef<HTMLSelectElement>(null);
  // A programme can take the practice up while it is open (the refetch after a refused save shows
  // it): from then its type and length are the stored ones, which are all the database will keep.
  const locked = practice?.inUse ?? false;
  const fixed = (d: PracticeDraft): PracticeDraft =>
    locked && practice ? { ...d, type: practice.type, duration: String(practice.durationMin) } : d;
  const draft = fixed(typed);
  const changed = !sameDraft(draft, fixed(base)) || recording !== null || video !== null || waiting;
  const errors = tried ? checkDraft(draft) : {};

  useEffect(() => {
    if (replacing !== null) keepMine.current?.focus();
  }, [replacing]);

  const set = <K extends keyof PracticeDraft>(field: K, value: PracticeDraft[K]) => {
    setDraft((d) => ({ ...d, [field]: value }));
    save.reset();
  };
  const applyTemplate = (id: string) => {
    const from = templates.find((p) => p.id === id);
    const next = from ? draftOf(from, { copy: true }) : emptyDraft();
    setTemplate(id);
    setBase(next);
    setDraft(next);
    setTried(false);
    setReplacing(null);
    setRecording(null);
    setVideo(null);
    save.reset();
  };
  const message = (field: DraftField) => {
    const e: DraftError | undefined = errors[field];
    if (e === undefined) return undefined;
    const key =
      e === 'required'
        ? field === 'duration'
          ? 'durationRequired'
          : field.startsWith('research')
            ? 'studyTitleRequired'
            : 'titleRequired'
        : e;
    return t(`coach.library.error.${key}`, {
      max: field.startsWith('title')
        ? TITLE_MAX
        : field.startsWith('instructions')
          ? INSTRUCTIONS_MAX
          : field.startsWith('benefits')
            ? BENEFITS_MAX
            : field.startsWith('research')
              ? STUDY_TITLE_MAX
              : MEDIA_URL_MAX,
    });
  };
  const back = (notice: LibraryNotice) => void navigate(BACK, { state: notice });

  return (
    <>
      <form
        ref={form}
        className="library-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (checking || waiting) return;
          setTried(true);
          const row = rowOf(draft);
          if (row === null) {
            // Focus the first field with a problem, once React has rendered the messages.
            requestAnimationFrame(() => {
              form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
            });
            return;
          }
          const changesFixed =
            practice !== null && (row.type !== practice.type || row.duration_min !== practice.durationMin);
          save.mutate(
            {
              id: practice?.id ?? newId,
              isNew: practice === null,
              row,
              changesFixed,
              recording,
              storedAudio: [opened, practice?.audioPath ?? null, ...maybe],
              video,
              storedVideo: [openedVideo, practice?.videoPath ?? null, ...maybeVideos],
            },
            {
              onError: (e) => {
                const lost = e instanceof LibraryFailed && e.reason === 'network';
                const path = recording?.path;
                if (path && lost) setMaybe((m) => (m.includes(path) ? m : [...m, path]));
                const clip = video?.path;
                if (clip && lost) setMaybeVideos((m) => (m.includes(clip) ? m : [...m, clip]));
                // The new video's file waited too long to be named (the purge may be taking it): the
                // next save sends it again under a new name, and the old file goes with the save
                // after (no practice names it) or with the purge.
                if (video && clip && e instanceof LibraryFailed && e.reason === 'videoLate') {
                  setMaybeVideos((m) => (m.includes(clip) ? m : [...m, clip]));
                  setVideo({ ...video, path: `${clip.split('/')[0] ?? ''}/${crypto.randomUUID()}.mp4` });
                }
              },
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
        {/* Until a template replaces the starter draft. */}
        {start && template === '' && (
          <p className="client-sub library-wide library-starter-note">{t('coach.library.starter.note')}</p>
        )}
        {practice === null && templates.length > 0 && (
          <div className="field library-wide">
            <label htmlFor={templateId} className="field-label">
              {t('coach.library.fromTemplate')}
            </label>
            <span className="field-select">
              <select
                id={templateId}
                ref={templateSelect}
                className="field-input"
                value={replacing ?? template}
                onChange={(e) => {
                  // Choosing what is already shown changes nothing (a repeated change event
                  // must never replace what was typed since).
                  if (e.target.value === (replacing ?? template)) return;
                  // Typed work is replaced only once the coach says so.
                  if (changed) setReplacing(e.target.value);
                  else applyTemplate(e.target.value);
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
            {replacing !== null && (
              <span className="library-actions" role="group" aria-labelledby={replaceId}>
                <span id={replaceId}>
                  {replacing === ''
                    ? t('coach.library.replaceAskBlank')
                    : t('coach.library.replaceAsk', {
                        title: titleIn(
                          templates.find((p) => p.id === replacing) ?? { titleEn: '', titleEs: '' },
                          i18n.language,
                        ),
                      })}
                </span>
                <Button
                  ref={keepMine}
                  variant="secondary"
                  onClick={() => {
                    setReplacing(null);
                    requestAnimationFrame(() => templateSelect.current?.focus());
                  }}
                >
                  {t('coach.library.replaceNo')}
                </Button>
                <Button
                  variant="quiet"
                  onClick={() => {
                    applyTemplate(replacing);
                    requestAnimationFrame(() => templateSelect.current?.focus());
                  }}
                >
                  {t('coach.library.replaceYes')}
                </Button>
              </span>
            )}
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
          hint={locked ? undefined : t('coach.library.durationHint')}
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
          benefits={draft.benefitsEn}
          titleError={message('titleEn')}
          instructionsError={message('instructionsEn')}
          benefitsError={message('benefitsEn')}
          onBenefits={(v) => {
            set('benefitsEn', v);
          }}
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
          benefits={draft.benefitsEs}
          titleError={message('titleEs')}
          instructionsError={message('instructionsEs')}
          benefitsError={message('benefitsEs')}
          onBenefits={(v) => {
            set('benefitsEs', v);
          }}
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
        <h2 className="library-wide library-section">{t('coach.library.guide.title')}</h2>
        <GuideFields
          draft={draft}
          set={set}
          errors={errors}
          message={message}
          coachId={localUserId()}
          recording={recording}
          onRecording={(r) => {
            setRecording(r);
            save.reset();
          }}
          onChecking={setChecking}
          video={video}
          onVideo={(v) => {
            setVideo(v);
            save.reset();
          }}
          onEncoding={setEncoding}
          onRecorderBusy={setRecorderBusy}
        />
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
          {waiting && !save.isPending && !checking ? (
            // A clip is being made smaller: Save waits for it, its label still there, a spinner beside.
            <Button type="submit" disabled className="library-save-waiting">
              <span className="btn-spinner" aria-hidden="true" />
              {t('coach.library.save')}
            </Button>
          ) : (
            <Button type="submit" loading={save.isPending || checking}>
              {t('coach.library.save')}
            </Button>
          )}
          <span role="alert" className="client-points-alert">
            {save.isError &&
              t(
                save.error instanceof LibraryFailed && save.error.reason !== null
                  ? SAVE_FAILED[save.error.reason]
                  : 'coach.library.saveRefused',
              )}
          </span>
        </div>
      </form>
      {practice !== null && <Lifecycle practice={practice} changed={changed} onDone={back} />}
    </>
  );
}

function Language({
  lang,
  heading,
  title,
  instructions,
  benefits,
  titleError,
  instructionsError,
  benefitsError,
  onTitle,
  onInstructions,
  onBenefits,
}: {
  lang: 'en' | 'es';
  heading: string;
  title: string;
  instructions: string;
  benefits: string;
  titleError: string | undefined;
  instructionsError: string | undefined;
  benefitsError: string | undefined;
  onTitle: (v: string) => void;
  onInstructions: (v: string) => void;
  onBenefits: (v: string) => void;
}) {
  const { t } = useTranslation();
  const textId = useId();
  const benefitsId = useId();
  const instructionsBox = useGrow(instructions);
  const benefitsBox = useGrow(benefits);
  // Only the language's own name and text carry its `lang`: labels and messages are the coach's.
  return (
    <fieldset className="library-language">
      <legend className="client-label" lang={lang}>
        {heading}
      </legend>
      <TextField
        label={t('coach.library.titleField')}
        value={title}
        error={titleError}
        autoComplete="off"
        lang={lang}
        onChange={(e) => {
          onTitle(e.target.value);
        }}
      />
      <div className="field">
        <label htmlFor={textId} className="field-label">
          {t('coach.library.instructions')}
        </label>
        <textarea
          id={textId}
          lang={lang}
          ref={instructionsBox}
          className="field-input library-instructions"
          rows={4}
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
      <div className="field">
        <label htmlFor={benefitsId} className="field-label">
          {t('coach.library.guide.benefits')}
        </label>
        <textarea
          id={benefitsId}
          lang={lang}
          ref={benefitsBox}
          className="field-input library-instructions"
          rows={3}
          value={benefits}
          aria-invalid={benefitsError ? true : undefined}
          aria-describedby={`${benefitsId}-hint ${benefitsId}-error`}
          onChange={(e) => {
            onBenefits(e.target.value);
          }}
        />
        <p id={`${benefitsId}-hint`} className="field-hint">
          {t('coach.library.guide.benefitsHint')}
        </p>
        <p id={`${benefitsId}-error`} className="field-error" role="alert">
          {benefitsError}
        </p>
      </div>
    </fieldset>
  );
}

/**
 * Archive or restore; delete only a practice no programme has used. Each leaves the page, so they
 * wait while the form above has unsaved changes.
 */
function Lifecycle({
  practice,
  changed,
  onDone,
}: {
  practice: Practice;
  changed: boolean;
  onDone: (n: LibraryNotice) => void;
}) {
  const { t, i18n } = useTranslation();
  const archive = useArchivePractice();
  const remove = useDeletePractice();
  const [confirming, setConfirming] = useState(false);
  const titleId = useId();
  const askId = useId();
  const changedId = useId();
  const keep = useRef<HTMLButtonElement>(null);
  const del = useRef<HTMLButtonElement>(null);
  const archiveButton = useRef<HTMLButtonElement>(null);
  const swapped = useRef(false);
  useEffect(() => {
    if (!swapped.current) return;
    (confirming ? keep : del).current?.focus();
  }, [confirming]);
  // Once enabled again after the refusal, Archive is what is left to do.
  const usedNow = remove.error instanceof LibraryFailed && remove.error.reason === 'used';
  useEffect(() => {
    if (usedNow && !remove.isPending) archiveButton.current?.focus();
  }, [usedNow, remove.isPending]);
  const name = titleIn(practice, i18n.language);
  const archived = practice.archivedAt !== null;
  const ask = (next: boolean) => {
    swapped.current = true;
    setConfirming(next);
    remove.reset();
  };
  const describedBy = changed ? changedId : undefined;
  return (
    <section className="library-lifecycle" aria-labelledby={titleId}>
      <h2 id={titleId} className="client-label">
        {t(archived ? 'coach.library.archivedTitle' : 'coach.library.archiveTitle')}
      </h2>
      <p className="client-sub">{t(archived ? 'coach.library.restoreBody' : 'coach.library.archiveBody')}</p>
      {changed && (
        <p id={changedId} className="client-sub">
          {t('coach.library.saveFirst')}
        </p>
      )}
      <div className="library-actions">
        <Button
          ref={archiveButton}
          variant="secondary"
          loading={archive.isPending}
          disabled={remove.isPending || changed}
          aria-describedby={describedBy}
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
            disabled={changed}
            aria-describedby={describedBy}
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
              ref={keep}
              variant="secondary"
              disabled={remove.isPending}
              onClick={() => {
                ask(false);
              }}
            >
              {t('coach.library.deleteNo')}
            </Button>
            <Button
              variant="quiet"
              loading={remove.isPending}
              disabled={changed}
              onClick={() => {
                remove.mutate(
                  { id: practice.id, audioPath: practice.audioPath, videoPath: practice.videoPath },
                  {
                    onSuccess: () => {
                      onDone({ notice: 'deleted', title: name });
                    },
                    // A programme took it up: the question goes (focus moves to Archive, below).
                    onError: (e) => {
                      if (e instanceof LibraryFailed && e.reason === 'used') {
                        swapped.current = false;
                        setConfirming(false);
                      }
                    },
                  },
                );
              }}
            >
              {t('coach.library.deleteYes')}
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
