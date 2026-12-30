import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import { clock } from '@/shared/guide';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { formatBytes } from '../usage/limits';
import { Listen } from './Listen';
import {
  boundsOf,
  meterFor,
  micProblem,
  openMicrophone,
  RECORD_MAX_S,
  recordSupport,
  startRecorder,
  takeFits,
  trimTake,
  type Meter,
  type Recorder,
  type Take,
} from './recordAudio';
import { meterShare, toDb } from './silence';

/** Below this the microphone hears nothing worth the name. */
const QUIET_DB = -60;
/** How long it may hear nothing before the panel says so. */
const QUIET_FOR_MS = 3000;
/** How often the meter is drawn. */
const METER_EVERY_MS = 50;

type Phase =
  | { kind: 'checking' }
  | { kind: 'unsupported'; why: 'no-aac' | 'no-mic' | 'load' }
  | { kind: 'ask'; bitrate: number }
  | { kind: 'opening'; bitrate: number }
  | { kind: 'blocked'; bitrate: number; problem: 'denied' | 'missing' | 'busy' | 'failed' }
  | { kind: 'ready'; bitrate: number }
  | { kind: 'recording'; bitrate: number; paused: boolean }
  | { kind: 'finishing'; bitrate: number }
  | { kind: 'review'; bitrate: number; take: Take; trimmed: Take | 'working' | 'failed' | null }
  | { kind: 'problem'; bitrate: number; problem: 'failed' | 'empty' };

/**
 * Record a practice in the coach's own voice (DECISIONS 2026-12-30), beside choosing a file: the
 * microphone with a word on why it is asked for, a level meter, record, pause, stop, listen back,
 * record again or keep, and an optional trim of the quiet at either end. The take is an M4A (AAC)
 * made on this computer as it is recorded; kept, it becomes the practice's new recording, which
 * uploads when the practice is saved, like a chosen file.
 */
export function RecordHere({
  roomLeft,
  onKeep,
  onClose,
  onBusy,
}: {
  /** Bytes left across every bucket, or null while unknown. */
  roomLeft: number | null;
  onKeep: (file: File, seconds: number) => void;
  onClose: () => void;
  /** A take is under way or waiting to be kept: the form waits for it before saving. */
  onBusy: (busy: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = formatLocale(i18n.language);
  const headingId = useId();
  const statusId = useId();
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const [trim, setTrim] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [, setTick] = useState(0);
  const [stoppedAtMax, setStoppedAtMax] = useState(false);
  const stream = useRef<MediaStream | null>(null);
  const meter = useRef<Meter | null>(null);
  const recorder = useRef<Recorder | null>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const live = useRef(true);

  const busy = phase.kind === 'recording' || phase.kind === 'finishing' || phase.kind === 'review';
  useEffect(() => {
    onBusy(busy);
  }, [busy, onBusy]);

  // What this browser can do, before anything is asked of the coach.
  useEffect(() => {
    live.current = true;
    heading.current?.focus();
    void recordSupport().then(
      (s) => {
        if (!live.current) return;
        setPhase(s.ok ? { kind: 'ask', bitrate: s.bitrate } : { kind: 'unsupported', why: s.why });
      },
      () => {
        if (live.current) setPhase({ kind: 'unsupported', why: 'load' });
      },
    );
    return () => {
      live.current = false;
      onBusy(false);
      recorder.current?.cancel();
      recorder.current = null;
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the panel opens
  }, []);

  /** Lets go of the microphone (its light goes out) and the meter. */
  function release() {
    meter.current?.close();
    meter.current = null;
    for (const track of stream.current?.getTracks() ?? []) track.stop();
    stream.current = null;
  }

  // The meter, drawn each frame while the microphone is open, without a render; and a line when it
  // has heard nothing for a few seconds.
  const open = phase.kind === 'ready' || phase.kind === 'recording';
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    let lastSound = performance.now();
    let saidQuiet = false;
    const bar = fill.current;
    let shown = -1;
    let last = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      // About 20 times a second is enough for the eye, and spares a slow computer's drawing.
      if (now - last < METER_EVERY_MS) return;
      last = now;
      const level = meter.current?.level() ?? 0;
      const share = Math.round(meterShare(level) * 50) / 50;
      if (share !== shown) {
        shown = share;
        bar?.style.setProperty('--level', String(share));
      }
      if (toDb(level) > QUIET_DB) lastSound = now;
      const isQuiet = now - lastSound > QUIET_FOR_MS;
      if (isQuiet !== saidQuiet) {
        saidQuiet = isQuiet;
        setQuiet(isQuiet);
      }
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      bar?.style.setProperty('--level', '0');
      setQuiet(false);
    };
  }, [open]);

  // The clock while recording, and the hour's end.
  const recording = phase.kind === 'recording' && !phase.paused;
  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => {
      setTick((n) => n + 1);
      if ((recorder.current?.seconds() ?? 0) >= RECORD_MAX_S) {
        setStoppedAtMax(true);
        void stop();
      }
    }, 500);
    return () => {
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stop reads refs only
  }, [recording]);

  // Focus follows the main button as it changes (Record → Pause → Carry on, Keep after Stop).
  useEffect(() => {
    if (phase.kind === 'ready' || phase.kind === 'review' || phase.kind === 'blocked') main.current?.focus();
  }, [phase.kind]);

  async function allow(bitrate: number) {
    setPhase({ kind: 'opening', bitrate });
    try {
      const s = await openMicrophone();
      if (!live.current) {
        for (const track of s.getTracks()) track.stop();
        return;
      }
      stream.current = s;
      meter.current = meterFor(s);
      setPhase({ kind: 'ready', bitrate });
    } catch (e) {
      if (live.current) setPhase({ kind: 'blocked', bitrate, problem: micProblem(e) });
    }
  }

  async function record(bitrate: number) {
    const track = stream.current?.getAudioTracks()[0];
    if (!track) {
      await allow(bitrate);
      return;
    }
    setStoppedAtMax(false);
    setTrim(false);
    try {
      recorder.current = await startRecorder(track, bitrate, () => {
        if (!live.current) return;
        recorder.current?.cancel();
        recorder.current = null;
        release();
        setPhase({ kind: 'problem', bitrate, problem: 'failed' });
      });
      if (live.current) setPhase({ kind: 'recording', bitrate, paused: false });
    } catch {
      if (live.current) setPhase({ kind: 'problem', bitrate, problem: 'failed' });
    }
  }

  async function stop() {
    const r = recorder.current;
    if (!r || phase.kind === 'finishing') return;
    recorder.current = null;
    const bitrate = 'bitrate' in phase ? phase.bitrate : 0;
    setPhase({ kind: 'finishing', bitrate });
    const take = await r.stop();
    release();
    if (!live.current) return;
    if ('problem' in take) setPhase({ kind: 'problem', bitrate, problem: take.problem });
    else setPhase({ kind: 'review', bitrate, take, trimmed: null });
  }

  /** Back to the start: the take dropped, the microphone opened again. */
  function again(bitrate: number) {
    recorder.current?.cancel();
    recorder.current = null;
    setTrim(false);
    void allow(bitrate);
  }

  function chooseTrim(on: boolean, take: Take, bitrate: number) {
    setTrim(on);
    if (!on) {
      setPhase({ kind: 'review', bitrate, take, trimmed: null });
      return;
    }
    const bounds = boundsOf(take);
    if (bounds.kind === 'silent' || !bounds.trims) {
      setPhase({ kind: 'review', bitrate, take, trimmed: take });
      return;
    }
    setPhase({ kind: 'review', bitrate, take, trimmed: 'working' });
    void trimTake(take, bounds).then((cut) => {
      if (!live.current) return;
      setPhase((p) => (p.kind === 'review' && p.take === take ? { ...p, trimmed: cut ?? 'failed' } : p));
    });
  }

  const size = (n: number) => formatBytes(n, lang).replace(/ /g, '\u00a0');
  const secondsText = (s: number) =>
    new Intl.NumberFormat(lang, { style: 'unit', unit: 'second', maximumFractionDigits: 1 }).format(s);

  // The take as it would be kept: trimmed when asked and ready, else whole.
  const review = phase.kind === 'review' ? phase : null;
  const chosen = review
    ? review.trimmed && typeof review.trimmed === 'object'
      ? review.trimmed
      : review.take
    : null;
  const silent = review !== null && boundsOf(review.take).kind === 'silent';
  const fits = chosen ? takeFits(chosen.blob.size, roomLeft) : null;
  const fileName = `${t('coach.library.guide.record.fileName')}.m4a`;
  const chosenBlob = chosen?.blob ?? null;
  const file = useMemo(
    () => (chosenBlob ? new File([chosenBlob], fileName, { type: 'audio/mp4' }) : null),
    [chosenBlob, fileName],
  );

  let status = '';
  if (phase.kind === 'checking') status = t('coach.library.guide.record.checking');
  else if (phase.kind === 'opening') status = t('coach.library.guide.record.opening');
  else if (phase.kind === 'ready')
    status = quiet ? t('coach.library.guide.record.quiet') : t('coach.library.guide.record.ready');
  else if (phase.kind === 'recording') {
    const time = clock(recorder.current?.seconds() ?? 0);
    status = quiet
      ? t('coach.library.guide.record.quiet')
      : t(phase.paused ? 'coach.library.guide.record.paused' : 'coach.library.guide.record.recording', {
          time,
        });
  } else if (phase.kind === 'finishing') status = t('coach.library.guide.record.finishing');
  else if (review && chosen)
    status = t('coach.library.guide.record.take', {
      details: `${clock(chosen.seconds)}, ${size(chosen.blob.size)}`,
    });

  let problem: string | null = null;
  if (phase.kind === 'unsupported') problem = t(`coach.library.guide.record.unsupported.${phase.why}`);
  else if (phase.kind === 'blocked') problem = t(`coach.library.guide.record.blocked.${phase.problem}`);
  else if (phase.kind === 'problem') problem = t(`coach.library.guide.record.${phase.problem}`);
  else if (silent) problem = t('coach.library.guide.record.silent');
  else if (fits) problem = t(`coach.library.guide.record.${fits === 'size' ? 'tooBig' : 'noRoom'}`);

  let trimLine = '';
  if (review && trim) {
    if (review.trimmed === 'working') trimLine = t('coach.library.guide.record.trimming');
    else if (review.trimmed === 'failed') trimLine = t('coach.library.guide.record.trimFailed');
    else if (review.trimmed === review.take) trimLine = t('coach.library.guide.record.nothingToTrim');
    else if (review.trimmed) {
      const b = boundsOf(review.take);
      if (b.kind === 'sound')
        trimLine = t('coach.library.guide.record.trimmed', {
          start: secondsText(b.start),
          end: secondsText(Math.max(0, review.take.seconds - b.end)),
        });
    }
  }

  const showMeter = phase.kind === 'ready' || phase.kind === 'recording' || phase.kind === 'opening';

  return (
    <section className="library-record" aria-labelledby={headingId}>
      <h3 id={headingId} ref={heading} tabIndex={-1} className="library-record-title">
        {t('coach.library.guide.record.title')}
      </h3>
      {(phase.kind === 'ask' || phase.kind === 'opening') && (
        <p className="field-hint">{t('coach.library.guide.record.ask')}</p>
      )}
      {showMeter && (
        <div className="library-record-meter" aria-hidden="true">
          <span ref={fill} className="library-record-meter-fill" />
        </div>
      )}
      <p id={statusId} className="library-recording-now library-record-status" role="status">
        {status}
      </p>
      {review && file && !silent && (
        <>
          <div className="library-actions">
            <Listen key={chosen?.blob.size ?? 0} file={file} stored={null} />
          </div>
          <label className="me-switch library-record-trim">
            <input
              type="checkbox"
              checked={trim}
              disabled={review.trimmed === 'working'}
              onChange={(e) => {
                chooseTrim(e.target.checked, review.take, review.bitrate);
              }}
            />
            <span>{t('coach.library.guide.record.trim')}</span>
          </label>
          <p className="field-hint" aria-live="polite">
            {trimLine}
          </p>
        </>
      )}
      <div className="library-actions">
        {phase.kind === 'ask' && (
          <Button ref={main} variant="secondary" onClick={() => void allow(phase.bitrate)}>
            <UiGlyph name="mic" />
            {t('coach.library.guide.record.allow')}
          </Button>
        )}
        {phase.kind === 'opening' && (
          <Button variant="secondary" loading>
            <UiGlyph name="mic" />
            {t('coach.library.guide.record.allow')}
          </Button>
        )}
        {(phase.kind === 'blocked' || phase.kind === 'problem') && (
          <Button ref={main} variant="secondary" onClick={() => void allow(phase.bitrate)}>
            <UiGlyph name="retry" />
            {t('coach.library.guide.record.tryAgain')}
          </Button>
        )}
        {phase.kind === 'ready' && (
          <Button ref={main} variant="secondary" onClick={() => void record(phase.bitrate)}>
            <UiGlyph name="mic" />
            {t('coach.library.guide.record.start')}
          </Button>
        )}
        {phase.kind === 'recording' && (
          <>
            <Button
              ref={main}
              variant="secondary"
              onClick={() => {
                if (phase.paused) recorder.current?.resume();
                else recorder.current?.pause();
                setPhase({ ...phase, paused: !phase.paused });
              }}
            >
              <UiGlyph name={phase.paused ? 'mic' : 'pause'} />
              {t(phase.paused ? 'coach.library.guide.record.resume' : 'coach.library.guide.record.pause')}
            </Button>
            <Button variant="secondary" onClick={() => void stop()}>
              <span className="library-record-stop" aria-hidden="true" />
              {t('coach.library.guide.record.stop')}
            </Button>
          </>
        )}
        {phase.kind === 'finishing' && (
          <Button variant="secondary" loading>
            {t('coach.library.guide.record.stop')}
          </Button>
        )}
        {review && (
          <>
            <Button
              ref={main}
              variant="secondary"
              disabled={silent || fits !== null || review.trimmed === 'working' || file === null}
              onClick={() => {
                if (!file || !chosen) return;
                onBusy(false);
                onKeep(file, chosen.seconds);
              }}
            >
              {t('coach.library.guide.record.keep')}
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                again(review.bitrate);
              }}
            >
              {t('coach.library.guide.record.again')}
            </Button>
          </>
        )}
        <Button variant="quiet" onClick={onClose}>
          {t('coach.library.guide.record.close')}
        </Button>
      </div>
      <p className="field-error" role="alert">
        {stoppedAtMax && review ? t('coach.library.guide.record.maxReached') : problem}
      </p>
      {busy && <p className="field-hint">{t('coach.library.guide.record.keepFirst')}</p>}
      <details className="library-record-tips">
        <summary>{t('coach.library.guide.record.tipsTitle')}</summary>
        <ul>
          {(['room', 'distance', 'level', 'pace', 'test'] as const).map((k) => (
            <li key={k}>{t(`coach.library.guide.record.tips.${k}`)}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
