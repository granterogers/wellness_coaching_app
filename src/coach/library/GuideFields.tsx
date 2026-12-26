import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { player, stopPlayer, unlockPlayer } from '@/adapters/player';
import { clock } from '@/shared/guide';
import {
  BREATH_LEAST,
  BREATH_MOST,
  recordingFile,
  STUDIES_MAX,
  type DraftError,
  type DraftField,
  type PracticeDraft,
} from '@/shared/library';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { Illustration } from '@/ui/Illustration';
import { ILLUSTRATIONS } from '@/ui/illustrations';
import { Segmented } from '@/ui/Segmented';
import { TextField } from '@/ui/TextField';
import { recordingUrl, type NewRecording } from './data';

const DRAWINGS = Object.keys(ILLUSTRATIONS);

type Set = <K extends keyof PracticeDraft>(field: K, value: PracticeDraft[K]) => void;

/**
 * What a practice carries beyond its words (DECISIONS 2026-12-26), as the coach sets it: a drawing,
 * when it suits best, a timer (the pacer with its four counts), the studies behind it and a
 * recording. "Why it helps" sits with each language's words, in the language fieldsets.
 */
export function GuideFields({
  draft,
  set,
  errors,
  message,
  coachId,
  recording,
  onRecording,
}: {
  draft: PracticeDraft;
  set: Set;
  errors: Partial<Record<DraftField, DraftError>>;
  message: (field: DraftField) => string | undefined;
  coachId: string | null;
  recording: NewRecording | null;
  onRecording: (r: NewRecording | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Drawing
        value={draft.illustration}
        onChange={(v) => {
          set('illustration', v);
        }}
      />
      <div className="library-choice">
        <p className="field-label" aria-hidden="true">
          {t('coach.library.guide.daypart')}
        </p>
        <Segmented
          label={t('coach.library.guide.daypart')}
          value={draft.daypart || 'any'}
          options={[
            { value: 'any', label: t('coach.library.guide.anyTime') },
            { value: 'day', label: t('coach.library.guide.day') },
            { value: 'night', label: t('coach.library.guide.night') },
          ]}
          onChange={(v) => {
            set('daypart', v === 'any' ? '' : v);
          }}
        />
        <p className="field-hint">{t('coach.library.guide.daypartHint')}</p>
      </div>
      <div className="library-choice">
        <p className="field-label" aria-hidden="true">
          {t('coach.library.guide.timer')}
        </p>
        <Segmented
          label={t('coach.library.guide.timer')}
          value={draft.timer || 'none'}
          options={[
            { value: 'none', label: t('coach.library.guide.noTimer') },
            { value: 'countdown', label: t('coach.library.guide.countdown') },
            { value: 'breath', label: t('coach.library.guide.breath') },
          ]}
          onChange={(v) => {
            set('timer', v === 'none' ? '' : v);
          }}
        />
        <p className="field-hint">
          {t(
            draft.timer === 'breath'
              ? 'coach.library.guide.breathHint'
              : draft.timer === 'countdown'
                ? 'coach.library.guide.countdownHint'
                : 'coach.library.guide.timerHint',
          )}
        </p>
      </div>
      {draft.timer === 'breath' && (
        <Pattern
          value={draft.breath}
          error={errors.breath ? message('breath') : undefined}
          onChange={(v) => {
            set('breath', v);
          }}
        />
      )}
      <Studies
        rows={draft.research}
        message={message}
        onChange={(v) => {
          set('research', v);
        }}
      />
      <Recording
        stored={draft.audioPath}
        recording={recording}
        coachId={coachId}
        onRemove={() => {
          set('audioPath', null);
          onRecording(null);
        }}
        onKeep={() => {
          onRecording(null);
        }}
        onChoose={onRecording}
      />
    </>
  );
}

/** The app's own drawings, each shown, as one radio group (arrow keys move, one Tab stop). */
function Drawing({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  const name = useId();
  return (
    <fieldset className="library-drawings library-wide">
      <legend className="field-label">{t('coach.library.guide.drawing')}</legend>
      <div className="library-drawing-grid">
        {['', ...DRAWINGS].map((d) => (
          <label key={d || 'none'} className="library-drawing press">
            <input
              type="radio"
              className="segment-input"
              name={name}
              value={d}
              checked={value === d}
              onChange={() => {
                onChange(d);
              }}
            />
            {d ? <Illustration name={d} /> : <span className="library-drawing-none" aria-hidden="true" />}
            <span>{t(d ? `coach.library.drawing.${d}` : 'coach.library.guide.noDrawing')}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const PHASES = ['in', 'holdIn', 'out', 'holdOut'] as const;

function Pattern({
  value,
  error,
  onChange,
}: {
  value: PracticeDraft['breath'];
  error: string | undefined;
  onChange: (v: PracticeDraft['breath']) => void;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  return (
    <fieldset className="library-pattern library-wide">
      <legend className="field-label">{t('coach.library.guide.pattern')}</legend>
      <div className="library-pattern-row">
        {PHASES.map((phase, i) => (
          <TextField
            key={phase}
            label={t(`coach.library.guide.phase.${phase}`)}
            inputMode="numeric"
            value={value[i] ?? ''}
            hint={t('coach.library.guide.seconds', { least: BREATH_LEAST[i], most: BREATH_MOST })}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => {
              const next = [...value] as [string, string, string, string];
              next[i] = e.target.value;
              onChange(next);
            }}
          />
        ))}
      </div>
      <p id={errorId} className="field-error" role="alert">
        {error}
      </p>
    </fieldset>
  );
}

function Studies({
  rows,
  message,
  onChange,
}: {
  rows: PracticeDraft['research'];
  message: (field: DraftField) => string | undefined;
  onChange: (v: PracticeDraft['research']) => void;
}) {
  const { t } = useTranslation();
  // After adding, the new row's title; after removing, the row now in its place (the one before it
  // when the last went), or Add once none is left.
  const focusAfter = useRef<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const at = focusAfter.current;
    if (at === null) return;
    focusAfter.current = null;
    const row = list.current?.querySelectorAll('li')[at];
    (row?.querySelector('input') ?? add.current)?.focus();
  }, [rows.length]);
  const put = (i: number, field: 'title' | 'url', v: string) => {
    onChange(rows.map((r, j) => (j === i ? { ...r, [field]: v } : r)));
  };
  return (
    <fieldset className="library-studies library-wide">
      <legend className="field-label">{t('coach.library.guide.studies')}</legend>
      <p className="field-hint">{t('coach.library.guide.studiesHint', { max: STUDIES_MAX })}</p>
      {rows.length > 0 && (
        <ol ref={list} className="library-study-list">
          {rows.map((r, i) => (
            // Rows have no ids of their own; the place is what the coach sees.
            <li key={i} className="library-study">
              <TextField
                label={t('coach.library.guide.studyTitle', { n: i + 1 })}
                value={r.title}
                autoComplete="off"
                error={message(`research.${i}.title`)}
                onChange={(e) => {
                  put(i, 'title', e.target.value);
                }}
              />
              <TextField
                label={t('coach.library.guide.studyLink', { n: i + 1 })}
                type="url"
                inputMode="url"
                autoComplete="off"
                value={r.url}
                error={message(`research.${i}.url`)}
                onChange={(e) => {
                  put(i, 'url', e.target.value);
                }}
              />
              <Button
                variant="quiet"
                onClick={() => {
                  focusAfter.current = Math.min(i, rows.length - 2);
                  onChange(rows.filter((_, j) => j !== i));
                }}
              >
                {t('coach.library.guide.removeStudy', { n: i + 1 })}
              </Button>
            </li>
          ))}
        </ol>
      )}
      {rows.length < STUDIES_MAX && (
        <Button
          ref={add}
          variant="secondary"
          className="library-add-study"
          onClick={() => {
            focusAfter.current = rows.length;
            onChange([...rows, { title: '', url: '' }]);
          }}
        >
          {t('coach.library.guide.addStudy')}
        </Button>
      )}
    </fieldset>
  );
}

const MB = 1024 * 1024;

/**
 * The practice's recording: none (choose one), the one it has (hear it, replace it, take it away),
 * or a new one chosen (named, sized and timed, heard from the device) that goes up on save.
 */
function Recording({
  stored,
  recording,
  coachId,
  onChoose,
  onRemove,
  onKeep,
}: {
  stored: string | null;
  recording: NewRecording | null;
  coachId: string | null;
  onChoose: (r: NewRecording | null) => void;
  onRemove: () => void;
  /** Drop the new choice and keep the stored recording. */
  onKeep: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<'type' | 'size' | null>(null);
  const [timed, setTimed] = useState<{ path: string; seconds: number } | null>(null);
  const length = recording && timed?.path === recording.path ? timed.seconds : null;
  const statusId = useId();
  const has = recording !== null || stored !== null;

  // The new file's length, read from the device.
  useEffect(() => {
    if (!recording) return;
    const { path } = recording;
    const url = URL.createObjectURL(recording.file);
    const probe = new Audio();
    probe.preload = 'metadata';
    const done = () => {
      if (Number.isFinite(probe.duration)) setTimed({ path, seconds: probe.duration });
    };
    probe.addEventListener('loadedmetadata', done);
    probe.src = url;
    return () => {
      probe.removeEventListener('loadedmetadata', done);
      probe.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [recording]);

  return (
    <fieldset className="library-recording library-wide" aria-describedby={statusId}>
      <legend className="field-label">{t('coach.library.guide.recording')}</legend>
      <p className="field-hint">{t('coach.library.guide.recordingHint')}</p>
      <p id={statusId} className="library-recording-now" role="status">
        {recording
          ? t('coach.library.guide.recordingNew', {
              name: recording.file.name,
              details: [
                length !== null ? clock(length) : null,
                recording.file.size < MB / 10
                  ? t('coach.library.guide.underTenth')
                  : t('coach.library.guide.megabytes', { size: (recording.file.size / MB).toFixed(1) }),
              ]
                .filter(Boolean)
                .join(', '),
            })
          : stored
            ? t('coach.library.guide.recordingKept')
            : t('coach.library.guide.recordingNone')}
      </p>
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        accept=".mp3,.m4a,audio/mpeg,audio/mp4,audio/x-m4a"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file || !coachId) return;
          const ok = recordingFile(file.name, file.type, file.size);
          if (typeof ok === 'string') {
            setProblem(ok);
            return;
          }
          setProblem(null);
          onChoose({
            file,
            path: `${coachId}/${crypto.randomUUID()}.${ok.ext}`,
            contentType: ok.contentType,
          });
        }}
      />
      <div className="library-actions">
        {has && (
          <Listen key={recording?.path ?? stored ?? ''} file={recording?.file ?? null} stored={stored} />
        )}
        <Button
          variant="secondary"
          disabled={!coachId}
          onClick={() => {
            input.current?.click();
          }}
        >
          {t(has ? 'coach.library.guide.replaceRecording' : 'coach.library.guide.addRecording')}
        </Button>
        {recording && stored && (
          <Button
            variant="quiet"
            onClick={() => {
              setProblem(null);
              onKeep();
            }}
          >
            {t('coach.library.guide.keepRecording')}
          </Button>
        )}
        {has && (
          <Button
            variant="quiet"
            onClick={() => {
              setProblem(null);
              onRemove();
            }}
          >
            {t('coach.library.guide.removeRecording')}
          </Button>
        )}
      </div>
      <p className="field-error" role="alert">
        {problem && t(`coach.library.guide.recordingProblem.${problem}`)}
      </p>
    </fieldset>
  );
}

/** Hear the recording here: the new file from the device, or the stored one by a short link. */
function Listen({ file, stored }: { file: File | null; stored: string | null }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'failed'>('idle');
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      stopPlayer();
      if (url.current?.startsWith('blob:')) URL.revokeObjectURL(url.current);
    },
    [],
  );
  // A stored file's link lasts ten minutes: after a failure it is signed afresh.
  const fail = () => {
    if (!file) url.current = null;
    setState('failed');
  };
  const play = async () => {
    unlockPlayer();
    const el = player();
    if (!el) return;
    if (!url.current) {
      setState('loading');
      url.current = file ? URL.createObjectURL(file) : stored ? await recordingUrl(stored) : null;
      if (!url.current) {
        fail();
        return;
      }
    }
    el.onended = () => {
      setState('idle');
    };
    el.onerror = fail;
    if (el.src !== url.current) el.src = url.current;
    await el.play().then(() => {
      setState('playing');
    }, fail);
  };
  return (
    <>
      <Button
        variant="secondary"
        className="library-listen"
        onClick={() => {
          if (state === 'loading') return;
          if (state === 'playing') {
            player()?.pause();
            setState('idle');
          } else void play();
        }}
      >
        <UiGlyph name={state === 'playing' ? 'pause' : 'play'} />
        {t(state === 'playing' ? 'coach.library.guide.stop' : 'coach.library.guide.listen')}
      </Button>
      {state === 'failed' && (
        <span className="field-error" role="alert">
          {t('coach.library.guide.listenFailed')}
        </span>
      )}
    </>
  );
}
