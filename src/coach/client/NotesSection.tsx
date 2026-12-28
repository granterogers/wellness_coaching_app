import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import type { LinkStatus } from '@/shared/flags';
import { Button } from '@/ui/Button';
import { Skeleton } from '@/ui/States';
import {
  NOTE_COUNT_FROM,
  NOTE_MAX,
  noteLength,
  useAddNote,
  useCoachNotes,
  useDeleteNote,
  type CoachNote,
} from './notes';

/**
 * The coach's private notes about a client (brief §10): only the coach sees them, never the client.
 * Written while coaching is open (invited, active or paused); an ended link's are read-only.
 */
export function NotesSection({
  clientId,
  status,
  programmeId,
}: {
  clientId: string;
  status: LinkStatus;
  /** The programme running now, which a new note is filed under. */
  programmeId: string | null;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const textId = useId();
  const countId = useId();
  const open = status === 'invited' || status === 'active' || status === 'paused';
  const notes = useCoachNotes(clientId);
  const add = useAddNote(clientId);
  const [text, setText] = useState('');
  // One write id per draft: kept while the coach retries the same text, new once it changes.
  const [writeId, setWriteId] = useState(() => crypto.randomUUID());
  const input = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const trimmed = text.trim();
  // Nothing is cut: near the limit the note says how much room is left, and past it, by how much
  // it is over, and it can't be saved until it is shorter.
  const length = noteLength(text);
  const over = length > NOTE_MAX;
  const counting = length >= NOTE_COUNT_FROM;
  return (
    <section className="client-section client-notes" aria-labelledby={titleId}>
      <h2 id={titleId} ref={heading} tabIndex={-1} className="client-label">
        {t('coach.notes.title')}
      </h2>
      <p className="client-sub">{open ? t('coach.notes.private') : t('coach.notes.readOnly')}</p>
      {open && (
        <form
          className="client-notes-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!trimmed || over) return;
            add.mutate(
              { body: trimmed, programmeId, writeId },
              {
                onSuccess: () => {
                  setText('');
                  setWriteId(crypto.randomUUID());
                },
                // The button was disabled while saving: focus goes back to the text.
                onSettled: () => {
                  input.current?.focus();
                },
              },
            );
          }}
        >
          <label htmlFor={textId} className="field-label client-notes-label">
            {t('coach.notes.newLabel')}
          </label>
          <textarea
            id={textId}
            ref={input}
            className="field-input client-notes-input"
            rows={3}
            value={text}
            aria-invalid={over ? true : undefined}
            aria-describedby={counting ? countId : undefined}
            readOnly={add.isPending}
            onChange={(e) => {
              setText(e.target.value);
              setWriteId(crypto.randomUUID());
              add.reset();
            }}
          />
          {counting &&
            (over ? (
              <>
                {/* Said once as the note goes over; the count changing with each key isn't re-announced. */}
                <p className="sr-only" role="alert">
                  {t('coach.notes.tooLong')}
                </p>
                <p id={countId} className="field-error">
                  {t('coach.notes.over', { count: length - NOTE_MAX })}
                </p>
              </>
            ) : (
              <p id={countId} className="field-hint">
                {t('coach.notes.left', { count: NOTE_MAX - length })}
              </p>
            ))}
          <div className="client-notes-actions">
            <Button type="submit" variant="secondary" loading={add.isPending} disabled={!trimmed || over}>
              {t('coach.notes.save')}
            </Button>
            {add.isError && (
              <span role="alert" className="client-points-alert">
                {t('coach.notes.saveFailed')}
              </span>
            )}
          </div>
        </form>
      )}
      {notes.isPending ? (
        <Skeleton lines={2} label={t('coach.notes.loading')} />
      ) : notes.isError ? (
        <div className="client-points-error">
          <p className="client-sub">{t('coach.notes.loadFailed')}</p>
          <Button
            variant="quiet"
            onClick={() =>
              void notes.refetch().then((r) => {
                // The button goes with the error: focus goes to the section.
                if (r.isSuccess) heading.current?.focus();
              })
            }
          >
            {t('coach.retry')}
          </Button>
        </div>
      ) : notes.data.length === 0 ? (
        <p className="client-sub">{t('coach.notes.empty')}</p>
      ) : (
        <ul className="client-notes-list">
          {notes.data.map((n) => (
            <Note key={n.id} note={n} clientId={clientId} open={open} heading={heading} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Note({
  note,
  clientId,
  open,
  heading,
}: {
  note: CoachNote;
  clientId: string;
  open: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const { t, i18n } = useTranslation();
  const remove = useDeleteNote(clientId);
  const [confirming, setConfirming] = useState(false);
  const timeId = useId();
  const askId = useId();
  const keep = useRef<HTMLButtonElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const del = useRef<HTMLButtonElement>(null);
  // Focus follows the swap: into the question when it opens, back to Delete when it closes.
  const swapped = useRef(false);
  useEffect(() => {
    if (!swapped.current) return;
    (confirming ? keep : del).current?.focus();
  }, [confirming]);
  // "Delete note" was disabled while asking; on a refusal focus goes back to it (once enabled).
  useEffect(() => {
    if (remove.isError) yes.current?.focus();
  }, [remove.isError]);
  const locale = formatLocale(i18n.language);
  const at = new Date(note.createdAt);
  const day = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: at.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  }).format(at);
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at);
  const ask = (next: boolean) => {
    swapped.current = true;
    setConfirming(next);
  };
  return (
    <li className="client-note">
      <div className="client-note-head">
        <time id={timeId} dateTime={note.createdAt} className="client-note-time">
          {day} <span className="roster-data">{time}</span>
        </time>
        {open && !confirming && (
          <Button
            ref={del}
            variant="quiet"
            className="client-note-delete"
            aria-describedby={timeId}
            onClick={() => {
              ask(true);
            }}
          >
            {t('coach.notes.delete')}
          </Button>
        )}
      </div>
      <p className="client-note-body">{note.body}</p>
      {open && confirming && (
        <div className="client-notes-actions" role="group" aria-labelledby={askId}>
          <span id={askId}>{t('coach.notes.deleteAsk')}</span>
          <Button
            ref={yes}
            variant="quiet"
            loading={remove.isPending}
            onClick={() => {
              remove.mutate(note.id, {
                // The note is gone: focus goes to the section, not the page.
                onSuccess: () => heading.current?.focus(),
              });
            }}
          >
            {t('coach.notes.deleteYes')}
          </Button>
          <Button
            ref={keep}
            variant="quiet"
            disabled={remove.isPending}
            onClick={() => {
              ask(false);
              remove.reset();
            }}
          >
            {t('coach.notes.deleteNo')}
          </Button>
        </div>
      )}
      {remove.isError && (
        <span role="alert" className="client-points-alert">
          {t('coach.notes.deleteFailed')}
        </span>
      )}
    </li>
  );
}
