import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RecordingError, startRecording, type Recorder } from '@/adapters/recording';
import { saveVoiceNote } from '@/adapters/voiceOutbox';
import { clockOf, voiceSeconds } from '@/shared/voice';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';

/** Remembered once the client has allowed the microphone here, so the explanation shows once. */
const ASKED_KEY = 'grw-mic-asked';

type State =
  | { kind: 'idle'; message?: 'sent' | 'short' | 'failed' | 'saveFailed' }
  | { kind: 'ask' }
  | { kind: 'starting' }
  | { kind: 'recording'; recorder: Recorder }
  | { kind: 'denied' }
  | { kind: 'unsupported' };

/**
 * A voice note to Grant (brief §8), inside the feeling sheet. The first tap explains who hears it
 * before the browser asks for the microphone; then a breathing ring, a timer, Cancel and Send,
 * with a two-minute cap that sends what there is. A sent note is saved on the device and goes up
 * in the background, and the sheet says so. `onActive` tells the sheet to stop its idle timer while this is open.
 */
export function VoiceRecorder({ onActive }: { onActive: (active: boolean) => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef<Recorder | null>(null);
  const sendRef = useRef<() => void>(() => undefined);
  // Bumped by Cancel and closing, so a microphone that answers afterwards is let go at once.
  const attempt = useRef(0);
  const active = state.kind !== 'idle';

  useEffect(() => {
    onActive(active);
  }, [active, onActive]);

  // Closing the sheet mid-recording throws the recording away and frees the microphone.
  useEffect(
    () => () => {
      attempt.current++;
      recorderRef.current?.cancel();
    },
    [],
  );

  useEffect(() => {
    if (state.kind !== 'recording') return;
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
    try {
      const recorder = await startRecording(() => {
        sendRef.current();
      });
      localStorage.setItem(ASKED_KEY, '1');
      if (mine !== attempt.current) {
        recorder.cancel();
        return;
      }
      recorderRef.current = recorder;
      setState({ kind: 'recording', recorder });
    } catch (error) {
      if (mine !== attempt.current) return;
      const problem = error instanceof RecordingError ? error.problem : 'failed';
      setState(problem === 'failed' ? { kind: 'idle', message: 'failed' } : { kind: problem });
    }
  };

  const send = async () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    recorderRef.current = null;
    const recorded = await recorder.stop();
    const durationSec = voiceSeconds(recorded.elapsedMs);
    if (durationSec === null) {
      setState({ kind: 'idle', message: 'short' });
      return;
    }
    const saved = await saveVoiceNote({ blob: recorded.blob, mimeType: recorded.mimeType, durationSec });
    if (!saved) {
      setState({ kind: 'idle', message: 'saveFailed' });
      return;
    }
    setState({ kind: 'idle', message: 'sent' });
  };
  useEffect(() => {
    sendRef.current = () => void send();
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
      return (
        <div className="voice voice-live" role="group" aria-label={t('voice.recording')}>
          <div className="voice-meter">
            <span
              className="voice-ring"
              aria-hidden="true"
              data-live={state.kind === 'recording' || undefined}
            >
              <UiGlyph name="mic" />
            </span>
            {/* Read out by assistive tech only when asked: a ticking clock would talk over the client. */}
            <span className="voice-clock" aria-label={t('voice.elapsed', { time: clockOf(elapsed) })}>
              {clockOf(elapsed)}
            </span>
          </div>
          <p className="field-hint">{t('voice.cap')}</p>
          <div className="voice-actions">
            <Button type="button" disabled={state.kind !== 'recording'} onClick={() => void send()}>
              {t('voice.send')}
            </Button>
            <Button type="button" variant="quiet" onClick={cancel}>
              {t('voice.cancel')}
            </Button>
          </div>
        </div>
      );
  }
}
