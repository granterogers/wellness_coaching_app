import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Drawer } from 'vaul';
import { MOODS, type Mood } from '@/shared/practice';
import { MoodGlyph, UiGlyph } from '@/ui/Glyph';
import { Button } from '@/ui/Button';

/** How long the sheet waits, untouched, before closing itself (brief §8). */
export const IDLE_CLOSE_MS = 5000;

/**
 * "How do you feel?" after a tick (brief §8). One tap on a mood saves it and closes the sheet.
 * With "Add a note" open, a tap picks the mood instead and "Save note" sends both (every note
 * goes with a mood). The completion is already saved, so closing loses nothing. Closes itself
 * after IDLE_CLOSE_MS untouched; any interaction restarts the wait, and typing holds it open.
 */
export function FeelSheet({
  open,
  onClose,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (mood: Mood, note: string | null) => void;
}) {
  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="sheet-overlay" />
        {/* The content unmounts when the sheet closes, so each opening starts fresh. */}
        <FeelContent onClose={onClose} onSave={onSave} />
      </Drawer.Portal>
    </Drawer.Root>
  );
}

function FeelContent({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (mood: Mood, note: string | null) => void;
}) {
  const { t } = useTranslation();
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<Mood | null>(null);
  const [typing, setTyping] = useState(false);
  const [touched, setTouched] = useState(0);
  const noteId = useId();
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (typing) return;
    const timer = setTimeout(() => {
      closeRef.current();
    }, IDLE_CLOSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [typing, touched]);

  const touch = () => {
    setTouched((n) => n + 1);
  };

  return (
    <Drawer.Content className="sheet" onPointerDown={touch} onKeyDown={touch}>
      <div className="sheet-handle" aria-hidden="true" />
      <Drawer.Title className="font-display text-prompt">{t('today.feelTitle')}</Drawer.Title>
      <Drawer.Description className="sheet-body">{t('today.feelBody')}</Drawer.Description>
      <div className="moods">
        {MOODS.map((mood) => (
          <button
            key={mood}
            type="button"
            className="mood"
            aria-pressed={noteOpen ? picked === mood : undefined}
            onClick={() => {
              if (noteOpen) setPicked(mood);
              else onSave(mood, null);
            }}
          >
            <MoodGlyph mood={mood} />
            <span>{t(`mood.${mood}`)}</span>
          </button>
        ))}
      </div>
      {noteOpen ? (
        <form
          className="sheet-note"
          onSubmit={(e) => {
            e.preventDefault();
            if (picked !== null) onSave(picked, note.trim() || null);
          }}
        >
          <label htmlFor={noteId} className="field-label">
            {t('today.noteLabel')}
          </label>
          <textarea
            id={noteId}
            className="field-input"
            rows={3}
            maxLength={1000}
            aria-describedby={picked === null ? `${noteId}-hint` : undefined}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
            }}
            onFocus={() => {
              setTyping(true);
            }}
            onBlur={() => {
              setTyping(false);
              touch();
            }}
          />
          {picked === null && (
            <p id={`${noteId}-hint`} className="field-hint">
              {t('today.pickMood')}
            </p>
          )}
          <Button type="submit" variant="secondary" disabled={picked === null}>
            {t('today.saveNote')}
          </Button>
        </form>
      ) : (
        <button
          type="button"
          className="sheet-more"
          aria-expanded={false}
          onClick={() => {
            setNoteOpen(true);
          }}
        >
          <UiGlyph name="chevron" />
          <span>{t('today.addNote')}</span>
        </button>
      )}
    </Drawer.Content>
  );
}
