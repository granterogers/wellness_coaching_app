import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  checkSupplement,
  emptySupplement,
  supplementRowOf,
  type SupplementDraft,
  type SupplementField,
} from '@/shared/supplements';
import { Button } from '@/ui/Button';
import { ErrorState, Skeleton } from '@/ui/States';
import { UiGlyph } from '@/ui/Glyph';
import { TextField } from '@/ui/TextField';
import { useArchivePractice } from '../library/data';
import { supplementTitle, useSaveSupplement, useSupplements, type Supplement } from './data';

/**
 * The library's supplements (DECISIONS 2026-12-23): a short list under the practices, each with
 * its usual amount and the coach's note, added and changed in place. A supplement a programme has
 * used is archived, never deleted, as a practice is.
 */
export function SupplementLibrary() {
  const { t, i18n } = useTranslation();
  const supplements = useSupplements();
  const heading = useRef<HTMLHeadingElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const newButton = useRef<HTMLButtonElement>(null);
  const archive = useArchivePractice();
  const say = (text: string) => {
    setSaid('');
    requestAnimationFrame(() => {
      setSaid(text);
    });
  };
  useEffect(() => {
    heading.current?.focus();
  }, [supplements.status]);
  const list = supplements.data ?? [];
  const current = list.filter((s) => s.archivedAt === null);
  const archived = list.filter((s) => s.archivedAt !== null);
  const row = (s: Supplement) => {
    const title = supplementTitle(s, i18n.language);
    if (editing === s.id)
      return (
        <li key={s.id} className="supplement-lib-row">
          <SupplementForm
            supplement={s}
            onDone={(savedTitle) => {
              setEditing(null);
              if (savedTitle) say(t('coach.supplements.saved', { title: savedTitle }));
            }}
          />
        </li>
      );
    return (
      <li key={s.id} className="library-row supplement-lib-row">
        <span className="library-tint" aria-hidden="true">
          <UiGlyph name="capsule" />
        </span>
        <span className="library-names">
          <span className="programme-item-title">{title}</span>
          <span className="client-sub">{s.amount}</span>
        </span>
        <span className="library-facts">
          {s.archivedAt === null && (
            <Button
              variant="quiet"
              aria-label={t('coach.supplements.editItem', { title })}
              onClick={() => {
                setEditing(s.id);
              }}
            >
              {t('coach.supplements.edit')}
            </Button>
          )}
          <Button
            variant="quiet"
            loading={archive.isPending && archive.variables.id === s.id}
            aria-label={t(
              s.archivedAt === null ? 'coach.supplements.archiveItem' : 'coach.supplements.restoreItem',
              { title },
            )}
            onClick={() => {
              const toArchive = s.archivedAt === null;
              void archive.mutateAsync({ id: s.id, archive: toArchive }).then(
                () => {
                  say(
                    t(toArchive ? 'coach.supplements.archivedSaid' : 'coach.supplements.restoredSaid', {
                      title,
                    }),
                  );
                },
                () => {
                  say(t('coach.supplements.error.failed'));
                },
              );
            }}
          >
            {t(s.archivedAt === null ? 'coach.supplements.archive' : 'coach.supplements.restore')}
          </Button>
        </span>
      </li>
    );
  };

  let body;
  if (supplements.isPending) body = <Skeleton lines={3} label={t('coach.supplements.loading')} />;
  else if (supplements.isError && supplements.data === undefined)
    body = (
      <ErrorState
        title={t('coach.supplements.loadFailed')}
        body={t('coach.library.errorBody')}
        retryLabel={t('coach.retry')}
        onRetry={() => void supplements.refetch()}
      />
    );
  else
    body = (
      <>
        {editing === 'new' && (
          <SupplementForm
            supplement={null}
            onDone={(savedTitle) => {
              setEditing(null);
              if (savedTitle) say(t('coach.supplements.saved', { title: savedTitle }));
              requestAnimationFrame(() => newButton.current?.focus());
            }}
          />
        )}
        {current.length > 0 ? (
          <ul className="library-list">{current.map(row)}</ul>
        ) : (
          editing !== 'new' && <p className="client-sub">{t('coach.supplements.empty')}</p>
        )}
        {archived.length > 0 && (
          <details className="library-archived">
            <summary className="client-label">
              {t('coach.supplements.archived', { count: archived.length })}
            </summary>
            <ul className="library-list">{archived.map(row)}</ul>
          </details>
        )}
      </>
    );

  return (
    <main className="coach-main library supplement-library">
      <Link to="/coach/library" className="client-back">
        {t('coach.supplements.back')}
      </Link>
      <div className="library-head">
        <h1 ref={heading} tabIndex={-1} className="font-display text-title">
          {t('coach.supplements.title')}
        </h1>
        {editing !== 'new' && supplements.data && (
          <Button
            ref={newButton}
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('coach.supplements.new')}
          </Button>
        )}
      </div>
      <p className="client-sub library-intro">{t('coach.supplements.intro')}</p>
      <p role="status" className="library-notice">
        {said}
      </p>
      {body}
    </main>
  );
}

const ERROR_KEY: Record<SupplementField, Record<'required' | 'tooLong', string>> = {
  titleEn: { required: 'coach.supplements.error.required', tooLong: 'coach.supplements.error.tooLong' },
  titleEs: { required: 'coach.supplements.error.required', tooLong: 'coach.supplements.error.tooLong' },
  amount: { required: 'coach.supplements.error.required', tooLong: 'coach.supplements.error.amountTooLong' },
  noteEn: { required: 'coach.supplements.error.required', tooLong: 'coach.supplements.error.tooLong' },
  noteEs: { required: 'coach.supplements.error.required', tooLong: 'coach.supplements.error.tooLong' },
};

/** Adds a supplement, or changes one: both names, the usual amount, and an optional note. */
function SupplementForm({
  supplement,
  onDone,
}: {
  supplement: Supplement | null;
  /** The saved title, or null when cancelled. */
  onDone: (savedTitle: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const save = useSaveSupplement();
  const [id] = useState(() => supplement?.id ?? crypto.randomUUID());
  const [draft, setDraft] = useState<SupplementDraft>(() =>
    supplement
      ? {
          titleEn: supplement.titleEn,
          titleEs: supplement.titleEs,
          amount: supplement.amount,
          noteEn: supplement.noteEn,
          noteEs: supplement.noteEs,
        }
      : emptySupplement(),
  );
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const errors = tried ? checkSupplement(draft) : {};
  const field = (key: SupplementField, label: string, hint?: string) => {
    const error = errors[key];
    return (
      <TextField
        label={label}
        hint={hint}
        value={draft[key]}
        error={error ? t(ERROR_KEY[key][error]) : undefined}
        onChange={(e) => {
          const value = e.target.value;
          setDraft((d) => ({ ...d, [key]: value }));
        }}
      />
    );
  };
  return (
    <form
      ref={form}
      className="programme-form supplement-form"
      noValidate
      aria-label={
        supplement
          ? t('coach.supplements.editTitle', { title: supplementTitle(supplement, i18n.language) })
          : t('coach.supplements.newTitle')
      }
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (Object.keys(checkSupplement(draft)).length > 0) {
          requestAnimationFrame(() => {
            form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
          });
          return;
        }
        const row = supplementRowOf(draft);
        void save.mutateAsync({ id, isNew: supplement === null, row }).then(() => {
          onDone(i18n.language.startsWith('es') ? row.title_es : row.title_en);
        }, ignore);
      }}
    >
      {field('titleEn', t('coach.supplements.nameEn'))}
      {field('titleEs', t('coach.supplements.nameEs'))}
      {field('amount', t('coach.supplements.amount'), t('coach.supplements.amountHint'))}
      <span />
      {field('noteEn', t('coach.supplements.noteEn'), t('coach.supplements.noteHint'))}
      {field('noteEs', t('coach.supplements.noteEs'))}
      <p className="field-hint programme-wide">{t('coach.supplements.guidance')}</p>
      <p className="field-error programme-wide" role="alert">
        {save.isError && t('coach.supplements.error.failed')}
      </p>
      <div className="programme-actions programme-wide">
        <Button type="submit" loading={save.isPending}>
          {t('coach.supplements.save')}
        </Button>
        <Button
          variant="secondary"
          disabled={save.isPending}
          onClick={() => {
            onDone(null);
          }}
        >
          {t('coach.supplements.cancel')}
        </Button>
      </div>
    </form>
  );
}

const ignore = () => undefined;
