import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RecordingError, startRecording, type Recorder } from '@/adapters/recording';
import { keepAndSend } from '@/adapters/voiceOutbox';
import { clockOf, voiceSeconds } from '@/shared/voice';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';

/** Remembered once the client has allowed the microphone here, so the explanation shows once. */
const ASKED_KEY = 'grw-mic-asked';

type Message = 'sent' | 'short' | 'failed' | 'saveFailed' | 'empty' | 'tooLarge';
type State =
  | { kind: 'idle'; message?: Message }
  | { kind: 'ask' }
  | { kind: 'starting' }
  /** `interrupted`: something else took the microphone; what was recorded can still be sent. */
  | { kind: 'recording'; recorder: Recorder; interrupted?: boolean }
  | { kind: 'saving' }
  | { kind: 'denied' }
  | { kind: 'unsupported' };

/**
 * A voice note to Grant (brief §8), inside the feeling sheet. The first tap explains who hears it
 * before the browser asks for the microphone; then a breathing ring, a timer, Cancel and Send,
 * with a two-minute cap that sends what there is. If something else takes the microphone (a call,
 * the screen locking) the recording stops and the client chooses to send what there is or not.
 * A sent note is saved on the device and goes up in the background, and the sheet says so.
 * `onUse` tells the sheet how it's in use: open at all ('open': no idle close) or with the
 * microphone on or a note being kept ('live': nothing but Send or Cancel may end it).
 */
export type VoiceUse = 'none' | 'open' | 'live';

export function VoiceRecorder({
  onUse,
  onSent,
}: {
  onUse: (use: VoiceUse) => void;
  /** The server took a note sent from here (it then counts as the feeling's note, for its points). */
  onSent?: () => void;
}) {
  const { t } = useTranslation();
  // The latest onSent, until this recorder goes: a note the server takes after the sheet has closed
  // goes with no feeling.
  const onSentRef = useRef(onSent);
  useEffect(() => {
    onSentRef.current = onSent;
    return () => {
      onSentRef.current = undefined;
    };
  }, [onSent]);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef<Recorder | null>(null);
  const sendRef = useRef<() => void>(() => undefined);
  const interruptRef = useRef<() => void>(() => undefined);
  // Bumped by Cancel and closing, so a microphone that answers afterwards is let go at once.
  const attempt = useRef(0);
  const use: VoiceUse =
    state.kind === 'idle'
      ? 'none'
      : state.kind === 'starting' || state.kind === 'recording' || state.kind === 'saving'
        ? 'live'
        : 'open';

  useEffect(() => {
    onUse(use);
  }, [use, onUse]);

  // Unmounting (the sheet closed from outside) throws the recording away and frees the microphone.
  useEffect(
    () => () => {
      attempt.current++;
      recorderRef.current?.cancel();
      onUse('none');
    },
    [onUse],
  );

  useEffect(() => {
    if (state.kind !== 'recording' || state.interrupted) return;
    const { startedAt } = state.recorder;
    const id = setInterval(() => {
      setElapsed(performance.now() - startedAt);
    }, 250);
    return () => {
      clearInterval(id);
    };
  }, [state]);

  const begin = async () => {
    const mine = ++attempt.current;
    setState({ kind: 'starting' });
    setElapsed(0);
    let recorder: Recorder;
    try {
      recorder = await startRecording((why) => {
        if (why === 'cap') sendRef.current();
        else interruptRef.current();
      });
    } catch (error) {
      if (mine !== attempt.current) return;
      const problem = error instanceof RecordingError ? error.problem : 'failed';
      setState(problem === 'failed' ? { kind: 'idle', message: 'failed' } : { kind: problem });
      return;
    }
    if (mine !== attempt.current) {
      recorder.cancel();
      return;
    }
    recorderRef.current = recorder;
    setState({ kind: 'recording', recorder });
    try {
      localStorage.setItem(ASKED_KEY, '1');
    } catch {
      // Storage full or off: the explanation just shows again next time.
    }
  };

  const send = async () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    recorderRef.current = null;
    // Nothing can be cancelled from here on: the buttons wait while the note is kept.
    setState({ kind: 'saving' });
    let message: Message;
    try {
      const recorded = await recorder.stop();
      const durationSec = voiceSeconds(recorded.elapsedMs);
      if (durationSec === null) message = 'short';
      else {
        // Waits for the first try at sending: the server taking it is what lets the feeling say so.
        const saved = await keepAndSend(
          { blob: recorded.blob, mimeType: recorded.mimeType, durationSec },
          () => onSentRef.current?.(),
        );
        message = saved === 'saved' ? 'sent' : saved === 'failed' ? 'saveFailed' : saved;
      }
    } catch {
      message = 'saveFailed';
    }
    setState({ kind: 'idle', message });
  };
  useEffect(() => {
    sendRef.current = () => void send();
    interruptRef.current = () => {
      setState((s) => (s.kind === 'recording' ? { ...s, interrupted: true } : s));
      if (recorderRef.current) setElapsed(performance.now() - recorderRef.current.startedAt);
    };
  });

  const cancel = () => {
    attempt.current++;
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setState({ kind: 'idle' });
  };

  switch (state.kind) {
    case 'idle':
      return (
        <div className="voice">
          <button
            type="button"
            className="sheet-more"
            onClick={() => {
              if (localStorage.getItem(ASKED_KEY)) void begin();
              else setState({ kind: 'ask' });
            }}
          >
            <UiGlyph name="mic" />
            <span>{t('voice.record')}</span>
          </button>
          <p className="field-hint" role="status">
            {state.message && t(`voice.${state.message}`)}
          </p>
        </div>
      );
    case 'ask':
      return (
        <div className="voice" role="group" aria-label={t('voice.record')}>
          <p className="voice-why">{t('voice.why')}</p>
          <div className="voice-actions">
            <Button type="button" variant="secondary" onClick={() => void begin()}>
              {t('voice.allow')}
            </Button>
            <Button type="button" variant="quiet" onClick={cancel}>
              {t('voice.cancel')}
            </Button>
          </div>
        </div>
      );
    case 'denied':
    case 'unsupported':
      return (
        <div className="voice">
          <p className="voice-why" role="status">
            {t(`voice.${state.kind}`)}
          </p>
          <Button type="button" variant="quiet" onClick={cancel}>
            {t('voice.close')}
          </Button>
        </div>
      );
    case 'starting':
    case 'recording':
    case 'saving': {
      const live = state.kind === 'recording' && !state.interrupted;
      const stopped = state.kind === 'recording' && state.interrupted === true;
      return (
        <div className="voice voice-live" role="group" aria-label={t('voice.recording')}>
          <div className="voice-meter">
            <span className="voice-ring" aria-hidden="true" data-live={live || undefined}>
              <UiGlyph name="mic" />
            </span>
            {/* Read out by assistive tech only when asked: a ticking clock would talk over the client. */}
            <span className="voice-clock" aria-label={t('voice.elapsed', { time: clockOf(elapsed) })}>
              {clockOf(elapsed)}
            </span>
          </div>
          <p className="field-hint" role={stopped ? 'status' : undefined}>
            {stopped ? t('voice.interrupted') : t('voice.cap')}
          </p>
          <div className="voice-actions">
            <Button
              type="button"
              disabled={state.kind !== 'recording'}
              loading={state.kind === 'saving'}
              onClick={() => void send()}
            >
              {t('voice.send')}
            </Button>
            <Button type="button" variant="quiet" disabled={state.kind === 'saving'} onClick={cancel}>
              {t('voice.cancel')}
            </Button>
          </div>
        </div>
      );
    }
  }
}
