import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  openCamera,
  recordVideo,
  RecordingError,
  type Camera,
  type Facing,
  type Recorder,
} from '@/adapters/recording';
import { keepAndSend } from '@/adapters/voiceOutbox';
import { setConsent } from '@/client/me/data';
import { videoRoom, videoSeconds, videoSecondsLeft } from '@/shared/videoNote';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import type { VoiceUse } from './VoiceRecorder';
import { videoTimes } from './videoRoom';

/** Remembered once the client has allowed the camera here, so the explanation shows once. */
const ASKED_KEY = 'grw-camera-asked';

type Message = 'sent' | 'short' | 'failed' | 'consentFailed' | 'saveFailed' | 'empty' | 'tooLarge' | 'enough';
type State =
  | { kind: 'idle'; message?: Message; checking?: boolean }
  /** No video consent yet: what a video note is, and agreeing opens the camera. */
  | { kind: 'consent'; saving?: boolean }
  /** Consent given, the camera never asked for on this device: the browser's prompt comes next. */
  | { kind: 'ask' }
  | { kind: 'starting' }
  | { kind: 'preview'; camera: Camera; cameras: number }
  /** `interrupted`: the camera or microphone went; what was recorded can still be sent. */
  | { kind: 'recording'; camera: Camera; recorder: Recorder; interrupted?: boolean }
  | { kind: 'saving' }
  | { kind: 'denied' }
  | { kind: 'unsupported' };

/** How many cameras the device has (known once one is open); 1 when it can't tell. */
async function countCameras(): Promise<number> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return Math.max(1, devices.filter((d) => d.kind === 'videoinput').length);
  } catch {
    return 1;
  }
}

/**
 * A video note to the coach (DECISIONS 2026-12-28), inside the feeling sheet, beside the voice
 * note. Its own consent first (asked here, once, before the camera opens), then the camera's
 * preview with Switch camera, then up to 30 seconds with the seconds left, Cancel and Send; at the
 * cap it sends what there is. If the camera goes (a call, the screen locking) the client chooses to
 * send what there is or not. A sent video is saved on the device and goes up in the background.
 * `onUse` works as the voice recorder's: 'open' holds the sheet, 'live' leaves only Send or Cancel.
 */
export function VideoRecorder({
  consent,
  active = true,
  onUse,
  onSent,
}: {
  consent: boolean;
  /** False once the sheet starts to close: nothing may open from then on, and the camera goes off. */
  active?: boolean;
  onUse: (use: VoiceUse) => void;
  /** The server took a video sent from here (it then counts as the feeling's note, for its points). */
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
  const cameraRef = useRef<Camera | null>(null);
  const recorderRef = useRef<Recorder | null>(null);
  const sendRef = useRef<() => void>(() => undefined);
  const interruptRef = useRef<() => void>(() => undefined);
  const facing = useRef<Facing>('user');
  const box = useRef<HTMLDivElement>(null);
  // Focus follows the step: each step's first control, and back to "Record a video" after it.
  const lastKind = useRef<State['kind']>('idle');
  useEffect(() => {
    const was = lastKind.current;
    lastKind.current = state.kind;
    if (was === state.kind) return;
    // Without a step to go back from (the first render), nothing takes focus.
    box.current?.querySelector<HTMLElement>('[data-focus]:not(:disabled)')?.focus();
  }, [state.kind]);
  // Bumped by Cancel and closing, so a camera that answers afterwards is turned off at once.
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

  // Unmounting (the sheet closed from outside) throws the recording away and turns the camera off.
  useEffect(
    () => () => {
      attempt.current++;
      recorderRef.current?.cancel();
      cameraRef.current?.close();
      onUse('none');
    },
    [onUse],
  );

  // The sheet closing (its body stays a moment for the slide): a consent or camera still answering
  // opens nothing, and a camera already open goes off at once.
  useEffect(() => {
    if (active) return;
    attempt.current++;
    recorderRef.current?.cancel();
    recorderRef.current = null;
    cameraRef.current?.close();
    cameraRef.current = null;
  }, [active]);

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

  const open = async (side: Facing) => {
    const mine = ++attempt.current;
    cameraRef.current?.close();
    cameraRef.current = null;
    setState({ kind: 'starting' });
    let camera: Camera;
    try {
      camera = await openCamera(side);
    } catch (error) {
      if (mine !== attempt.current) return;
      const problem = error instanceof RecordingError ? error.problem : 'failed';
      setState(problem === 'failed' ? { kind: 'idle', message: 'failed' } : { kind: problem });
      return;
    }
    if (mine !== attempt.current) {
      camera.close();
      return;
    }
    facing.current = side;
    cameraRef.current = camera;
    try {
      localStorage.setItem(ASKED_KEY, '1');
    } catch {
      // Storage full or off: the explanation just shows again next time.
    }
    const cameras = await countCameras();
    if (mine !== attempt.current) return;
    setState({ kind: 'preview', camera, cameras });
  };

  const agree = async () => {
    // Closing the sheet or Not now while the consent saves bumps the attempt: then no camera opens.
    const mine = attempt.current;
    setState({ kind: 'consent', saving: true });
    const saved = await setConsent('video_notes', true).catch(() => 'failed' as const);
    if (mine !== attempt.current) return;
    if (saved === 'saved') void open(facing.current);
    else setState({ kind: 'idle', message: 'consentFailed' });
  };

  const record = () => {
    const camera = cameraRef.current;
    if (!camera) return;
    let recorder: Recorder;
    try {
      recorder = recordVideo(camera, (why) => {
        if (why === 'cap') sendRef.current();
        else interruptRef.current();
      });
    } catch {
      cameraRef.current = null;
      setState({ kind: 'idle', message: 'failed' });
      return;
    }
    recorderRef.current = recorder;
    setElapsed(0);
    setState({ kind: 'recording', camera, recorder });
  };

  const send = async () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    recorderRef.current = null;
    cameraRef.current = null;
    // Nothing can be cancelled from here on: the buttons wait while the video is kept.
    setState({ kind: 'saving' });
    let message: Message;
    try {
      const recorded = await recorder.stop();
      const durationSec = videoSeconds(recorded.elapsedMs);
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

  // A video the server's caps would refuse is never recorded: the caps are checked first (an
  // answer that doesn't come, offline say, lets it go ahead; the server still decides).
  const begin = async () => {
    const mine = ++attempt.current;
    setState({ kind: 'idle', checking: true });
    const times = await videoTimes();
    if (mine !== attempt.current) return;
    if (times && !videoRoom(times, Date.now())) {
      setState({ kind: 'idle', message: 'enough' });
      return;
    }
    if (!consent) setState({ kind: 'consent' });
    else if (localStorage.getItem(ASKED_KEY)) void open(facing.current);
    else setState({ kind: 'ask' });
  };

  const cancel = () => {
    attempt.current++;
    recorderRef.current?.cancel();
    recorderRef.current = null;
    cameraRef.current?.close();
    cameraRef.current = null;
    setState({ kind: 'idle' });
  };

  switch (state.kind) {
    case 'idle':
      return (
        <div className="voice" ref={box}>
          <button
            type="button"
            data-focus
            className="sheet-more"
            disabled={state.checking === true}
            onClick={() => void begin()}
          >
            <UiGlyph name="video" />
            <span>{t('video.record')}</span>
          </button>
          <p className="field-hint" role="status">
            {state.message && t(`video.${state.message}`)}
          </p>
        </div>
      );
    case 'consent':
    case 'ask':
      return (
        <div className="voice" role="group" aria-label={t('video.record')} ref={box}>
          <p className="voice-why">{t('video.why')}</p>
          <p className="field-hint">
            {t('video.camera')}
            {state.kind === 'consent' && <> {t('video.change')}</>}
          </p>
          <div className="voice-actions">
            {state.kind === 'consent' ? (
              <Button
                type="button"
                variant="secondary"
                data-focus
                loading={state.saving === true}
                onClick={() => void agree()}
              >
                {t('video.agree')}
              </Button>
            ) : (
              <Button type="button" variant="secondary" data-focus onClick={() => void open(facing.current)}>
                {t('video.allow')}
              </Button>
            )}
            <Button
              type="button"
              variant="quiet"
              disabled={state.kind === 'consent' && state.saving}
              onClick={cancel}
            >
              {t('video.notNow')}
            </Button>
          </div>
        </div>
      );
    case 'denied':
    case 'unsupported':
      return (
        <div className="voice" ref={box}>
          <p className="voice-why" role="status">
            {t(`video.${state.kind}`)}
          </p>
          <Button type="button" variant="quiet" className="voice-close" data-focus onClick={cancel}>
            {t('video.close')}
          </Button>
        </div>
      );
    case 'starting':
    case 'preview':
    case 'recording':
    case 'saving': {
      const camera = state.kind === 'preview' || state.kind === 'recording' ? state.camera : null;
      const live = state.kind === 'recording' && !state.interrupted;
      const stopped = state.kind === 'recording' && state.interrupted === true;
      const left = videoSecondsLeft(elapsed);
      return (
        <div
          className="voice video-live"
          role="group"
          aria-label={t(live ? 'video.recording' : 'video.preview')}
          ref={box}
        >
          <Preview
            camera={camera}
            mirrored={camera?.facing === 'user'}
            live={live}
            onFlip={
              state.kind === 'preview' && state.cameras > 1
                ? () => void open(facing.current === 'user' ? 'environment' : 'user')
                : undefined
            }
          />
          {state.kind === 'recording' ? (
            <p className="video-left" role={stopped ? 'status' : undefined}>
              {stopped ? (
                t('video.interrupted')
              ) : (
                // Not a live region: a ticking count would talk over the client.
                <span className="video-clock">{t('video.left', { count: left })}</span>
              )}
            </p>
          ) : (
            <p className="field-hint">{t('video.cap')}</p>
          )}
          <div className="voice-actions">
            {state.kind === 'recording' || state.kind === 'saving' ? (
              <Button
                type="button"
                data-focus
                disabled={state.kind !== 'recording'}
                loading={state.kind === 'saving'}
                onClick={() => void send()}
              >
                {t('video.send')}
              </Button>
            ) : (
              <Button type="button" data-focus disabled={state.kind !== 'preview'} onClick={record}>
                {t('video.start')}
              </Button>
            )}
            <Button type="button" variant="quiet" disabled={state.kind === 'saving'} onClick={cancel}>
              {t('video.cancel')}
            </Button>
          </div>
        </div>
      );
    }
  }
}

/** The camera's live picture (muted: the client hears themselves in the room, not twice). */
function Preview({
  camera,
  mirrored,
  live,
  onFlip,
}: {
  camera: Camera | null;
  mirrored: boolean;
  live: boolean;
  /** Switch camera, on the picture's corner, when the device has another one. */
  onFlip?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = camera?.stream ?? null;
    if (camera) void el.play().catch(() => undefined);
  }, [camera]);
  return (
    <div className="video-frame" data-live={live || undefined}>
      <video
        ref={ref}
        className="video-preview"
        data-mirrored={mirrored || undefined}
        muted
        playsInline
        autoPlay
        aria-hidden="true"
      />
      {onFlip && (
        <button type="button" className="video-flip" aria-label={t('video.flip')} onClick={onFlip}>
          <UiGlyph name="flip" />
        </button>
      )}
    </div>
  );
}
