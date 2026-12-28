import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Drawer } from 'vaul';
import { sheetFocus } from './sheetFocus';
import { MOODS, type Mood } from '@/shared/practice';
import { MoodGlyph, UiGlyph } from '@/ui/Glyph';
import { Button } from '@/ui/Button';
import { VideoRecorder } from './VideoRecorder';
import { VoiceRecorder, type VoiceUse } from './VoiceRecorder';
import { webHaptics } from '@/adapters/haptics';

/** How long the sheet waits, untouched, before closing itself (brief §8). */
export const IDLE_CLOSE_MS = 5000;

interface Picked {
  mood: Mood;
  note: string;
  spoken: boolean;
}

/**
 * "How do you feel?" after a tick (brief §8). One tap on a mood saves it and closes the sheet.
 * With "Add a note" open, a tap picks the mood instead and "Save note" sends both (every note
 * goes with a mood). The completion is already saved, so closing early loses nothing; once a mood
 * is picked, closing in any way saves it with the note so far. Closes itself after IDLE_CLOSE_MS
 * untouched, until "Add a note" or the voice recorder is opened; any interaction restarts the
 * wait. A voice note stands on its own (it isn't tied to the mood); once sent, the sheet says so
 * and the client can still pick how they feel. While a recording is under way only Send or Cancel
 * ends it: the sheet can't be dismissed, and a mood tap only picks, as with a note open. A video
 * note (DECISIONS 2026-12-28) sits beside the voice note and behaves the same; while one recorder
 * is open the other's button steps aside. A voice or video note sent from the sheet (kept on the
 * device to go up) goes with the feeling picked in it as its note (`spoken`), so it earns a note's
 * points as a written one does (DECISIONS 2026-12-28; the database keeps the flag only with consent
 * to send one); with no feeling picked it still goes to Grant, without them.
 */
export function FeelSheet({
  open,
  returnFocus,
  onClose,
  onSave,
  voice = false,
  video = false,
  videoConsent = false,
}: {
  /** What gets the focus back once the sheet has closed: what opened it. */
  returnFocus: () => HTMLElement | null;
  open: boolean;
  onClose: () => void;
  onSave: (mood: Mood, note: string | null, spoken: boolean) => void;
  /** Whether the client may send voice notes (consent given, and this browser can record). */
  voice?: boolean;
  /** Whether this browser can record a video note (consent is asked for on the first one). */
  video?: boolean;
  /** Whether video-note consent is already given. */
  videoConsent?: boolean;
}) {
  const picked = useRef<Picked | null>(null);
  // A recording in progress holds the sheet open: no swipe, tap outside or Escape closes it, so
  // only Send or Cancel ends it.
  const [voiceUse, setVoiceUse] = useState<VoiceUse>('none');
  const [videoUse, setVideoUse] = useState<VoiceUse>('none');
  const use: VoiceUse =
    voiceUse === 'live' || videoUse === 'live'
      ? 'live'
      : voiceUse === 'open' || videoUse === 'open'
        ? 'open'
        : 'none';
  const close = () => {
    const kept = picked.current;
    picked.current = null;
    if (kept) onSave(kept.mood, kept.note.trim() || null, kept.spoken);
    else onClose();
  };
  const save = (mood: Mood, note: string | null, spoken: boolean) => {
    picked.current = null;
    onSave(mood, note, spoken);
  };
  return (
    <Drawer.Root
      open={open}
      dismissible={use !== 'live'}
      // Let go of a drag that closes the sheet: a small tick, as the sheet goes.
      onRelease={(_event, stillOpen) => {
        if (!stillOpen) webHaptics.snap();
      }}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="sheet-overlay" />
        <Drawer.Content className="sheet" {...sheetFocus(returnFocus)}>
          {/* The body unmounts once the sheet has closed, so each opening starts fresh. */}
          <FeelBody
            open={open}
            picked={picked}
            onIdle={close}
            onSave={save}
            voice={voice}
            video={video}
            videoConsent={videoConsent}
            voiceUse={voiceUse}
            videoUse={videoUse}
            onVoiceUse={setVoiceUse}
            onVideoUse={setVideoUse}
          />
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

function FeelBody({
  open,
  picked: pickedRef,
  onIdle,
  onSave,
  voice,
  video,
  videoConsent,
  voiceUse: voiceRecorderUse,
  videoUse,
  onVoiceUse,
  onVideoUse,
}: {
  /** False from the moment the sheet starts to close (its body stays for the closing slide). */
  open: boolean;
  picked: RefObject<Picked | null>;
  onIdle: () => void;
  onSave: (mood: Mood, note: string | null, spoken: boolean) => void;
  voice: boolean;
  video: boolean;
  videoConsent: boolean;
  voiceUse: VoiceUse;
  videoUse: VoiceUse;
  onVoiceUse: (use: VoiceUse) => void;
  onVideoUse: (use: VoiceUse) => void;
}) {
  const { t } = useTranslation();
  // Either recorder in use counts as the sheet's recorder in use.
  const voiceUse: VoiceUse =
    voiceRecorderUse === 'live' || videoUse === 'live'
      ? 'live'
      : voiceRecorderUse === 'open' || videoUse === 'open'
        ? 'open'
        : 'none';
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<Mood | null>(null);
  // A voice or video note went from this sheet: it rides on the feeling as its note.
  const [spoken, setSpoken] = useState(false);
  const markSpoken = useCallback(() => {
    setSpoken(true);
  }, []);
  const [touched, setTouched] = useState(0);
  const noteId = useId();
  const noteField = useRef<HTMLTextAreaElement>(null);
  const idleRef = useRef(onIdle);
  useEffect(() => {
    idleRef.current = onIdle;
  }, [onIdle]);

  // What closing the sheet would save.
  useEffect(() => {
    pickedRef.current = picked === null ? null : { mood: picked, note, spoken };
  }, [pickedRef, picked, note, spoken]);

  useEffect(() => {
    // An open note or recorder holds the sheet open.
    if (noteOpen || voiceUse !== 'none') return;
    const timer = setTimeout(() => {
      idleRef.current();
    }, IDLE_CLOSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [noteOpen, voiceUse, touched]);

  useEffect(() => {
    if (noteOpen) noteField.current?.focus();
  }, [noteOpen]);

  // Any interaction inside the sheet restarts the idle wait.
  const watch = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const touch = () => {
      setTouched((n) => n + 1);
    };
    const events = ['pointerdown', 'keydown', 'focusin'] as const;
    for (const name of events) el.addEventListener(name, touch);
    return () => {
      for (const name of events) el.removeEventListener(name, touch);
    };
  }, []);

  // While a recording is under way a mood tap only picks the mood (saved when the sheet closes),
  // so nothing but Send or Cancel ends the recording.
  const live = voiceUse === 'live';
  const picking = noteOpen || live;

  return (
    <div className="sheet-inner" ref={watch}>
      <div className="sheet-handle" aria-hidden="true" />
      <Drawer.Title className="font-display text-prompt">{t('today.feelTitle')}</Drawer.Title>
      {/* With the camera's steps open the sheet holds only them, so the picture and its buttons fit. */}
      <Drawer.Description className={videoUse === 'none' ? 'sheet-body' : 'sr-only'}>
        {t('today.feelBody')}
      </Drawer.Description>
      <div className="moods" hidden={videoUse !== 'none'}>
        {MOODS.map((mood) => (
          <button
            key={mood}
            type="button"
            className="mood"
            // A picked mood stays pressed until the sheet saves it, also once a recording has gone.
            aria-pressed={picking || picked !== null ? picked === mood : undefined}
            onClick={() => {
              webHaptics.select();
              if (picking) setPicked(mood);
              else onSave(mood, null, spoken);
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
            if (picked !== null && !live) onSave(picked, note.trim() || null, spoken);
          }}
        >
          <label htmlFor={noteId} className="field-label">
            {t('today.noteLabel')}
          </label>
          <textarea
            id={noteId}
            ref={noteField}
            className="field-input"
            rows={3}
            maxLength={1000}
            aria-describedby={picked === null ? `${noteId}-hint` : undefined}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
            }}
          />
          {picked === null && (
            <p id={`${noteId}-hint`} className="field-hint">
              {t('today.pickMood')}
            </p>
          )}
          <Button type="submit" variant="secondary" disabled={picked === null || live}>
            {t('today.saveNote')}
          </Button>
        </form>
      ) : (
        videoUse === 'none' && (
          <button
            type="button"
            className="sheet-more"
            onClick={() => {
              setNoteOpen(true);
            }}
          >
            <UiGlyph name="chevron" />
            <span>{t('today.addNote')}</span>
          </button>
        )
      )}
      {voice && videoUse === 'none' && <VoiceRecorder onUse={onVoiceUse} onSent={markSpoken} />}
      {video && voiceRecorderUse === 'none' && (
        <VideoRecorder consent={videoConsent} active={open} onUse={onVideoUse} onSent={markSpoken} />
      )}
    </div>
  );
}
