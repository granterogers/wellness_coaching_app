import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import { clock } from '@/shared/guide';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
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

/** A mebibyte, as the recording field counts them. */
const MB = 1024 * 1024;

/** Below this the microphone hears nothing worth the name. */
const QUIET_DB = -60;
/** How long it may hear nothing before the panel says so: soon while getting ready; while
 * recording, long enough for a guided practice's silences, and longer once a voice has been heard. */
const QUIET_FOR_MS = 3000;
const QUIET_RECORDING_MS = 10_000;
const QUIET_AFTER_SOUND_MS = 15_000;
/** A voice, not the room. */
const SOUND_DB = -45;
/** How often the meter is drawn. */
const METER_EVERY_MS = 50;

/** A key per take (its blob), so the player starts afresh for each and only for each. */
const takeKeys = new WeakMap<Blob, number>();
let lastTakeKey = 0;
function takeKey(blob: Blob): number {
  let key = takeKeys.get(blob);
  if (key === undefined) {
    key = ++lastTakeKey;
    takeKeys.set(blob, key);
  }
  return key;
}

type Phase =
  | { kind: 'checking' }
  | { kind: 'unsupported'; why: 'no-aac' | 'no-mic' | 'load' }
  | { kind: 'ask'; bitrate: number }
  | { kind: 'opening'; bitrate: number }
  | { kind: 'blocked'; bitrate: number; problem: 'denied' | 'missing' | 'busy' | 'failed' }
  | { kind: 'ready'; bitrate: number }
  | { kind: 'starting'; bitrate: number }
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
  const confirmId = useId();
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const [trim, setTrim] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [, setTick] = useState(0);
  const [stoppedAtMax, setStoppedAtMax] = useState(false);
  // The microphone went away in the middle of a take (unplugged, or taken by the system).
  const [micLost, setMicLost] = useState(false);
  // Close or Record again with a take that would be lost: asked once, inline.
  const [confirm, setConfirm] = useState<'close' | 'again' | null>(null);
  const paused = useRef(false);
  const recordingNow = useRef(false);
  const goBack = useRef<HTMLButtonElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const meter = useRef<Meter | null>(null);
  const recorder = useRef<Recorder | null>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const live = useRef(true);
  const starting = useRef(false);
  const bitrateRef = useRef(0);

  const busy =
    phase.kind === 'starting' ||
    phase.kind === 'recording' ||
    phase.kind === 'finishing' ||
    phase.kind === 'review';
  // A take that Close or Record again would throw away.
  // A silent take is nothing to lose.
  const atStake =
    phase.kind === 'recording' || (phase.kind === 'review' && boundsOf(phase.take).kind !== 'silent');
  // Asked only while there is a take to lose (one that stopped meanwhile needs no asking).
  const asking = atStake ? confirm : null;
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
        if (s.ok) bitrateRef.current = s.bitrate;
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
  const open = phase.kind === 'ready' || phase.kind === 'starting' || phase.kind === 'recording';
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    let lastSound = performance.now();
    let heard = false;
    let saidQuiet = false;
    const bar = fill.current;
    let shown = -1;
    let last = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      // About 20 times a second is enough for the eye, and spares a slow computer's drawing.
      if (now - last < METER_EVERY_MS) return;
      last = now;
      // Paused, the meter rests: nothing is being recorded.
      const level = paused.current ? 0 : (meter.current?.level() ?? 0);
      const share = Math.round(meterShare(level) * 50) / 50;
      if (share !== shown) {
        shown = share;
        bar?.style.setProperty('--level', String(share));
      }
      const db = toDb(level);
      if (db > SOUND_DB) heard = true;
      // Paused, nobody is speaking on purpose: the quiet isn't news.
      if (db > QUIET_DB || paused.current) lastSound = now;
      const hold = !recordingNow.current ? QUIET_FOR_MS : heard ? QUIET_AFTER_SOUND_MS : QUIET_RECORDING_MS;
      const isQuiet = now - lastSound > hold;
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

  // Focus stays on the main button as it changes (Use the microphone → Record → Pause → Keep), as
  // it comes back from waiting (a button waiting is disabled, which lets go of the focus).
  useEffect(() => {
    if (['ready', 'recording', 'review', 'blocked', 'problem'].includes(phase.kind)) main.current?.focus();
  }, [phase.kind]);
  useEffect(() => {
    if (asking) goBack.current?.focus();
  }, [asking]);

  async function allow(bitrate: number) {
    // Whatever was open before goes first, so a second try never leaves a microphone running.
    release();
    setMicLost(false);
    setPhase({ kind: 'opening', bitrate });
    try {
      const s = await openMicrophone();
      if (!live.current) {
        for (const track of s.getTracks()) track.stop();
        return;
      }
      release();
      stream.current = s;
      meter.current = meterFor(s);
      // Unplugged (or taken by the system): a take under way stops and keeps what it has.
      s.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (stream.current !== s || !live.current) return;
        if (recorder.current) {
          setMicLost(true);
          void stop();
        } else {
          release();
          setPhase({ kind: 'blocked', bitrate, problem: 'missing' });
        }
      });
      setPhase({ kind: 'ready', bitrate });
    } catch (e) {
      if (live.current) setPhase({ kind: 'blocked', bitrate, problem: micProblem(e) });
    }
  }

  async function record(bitrate: number) {
    // One recorder at a time: Record waits (and is disabled) until the first has started.
    if (starting.current || recorder.current) return;
    const track = stream.current?.getAudioTracks()[0];
    if (!track) {
      await allow(bitrate);
      return;
    }
    starting.current = true;
    setStoppedAtMax(false);
    setTrim(false);
    setPhase({ kind: 'starting', bitrate });
    try {
      const r = await startRecorder(track, bitrate, () => {
        if (!live.current || recorder.current !== r) return;
        recorder.current = null;
        recordingNow.current = false;
        r.cancel();
        release();
        setPhase({ kind: 'problem', bitrate, problem: 'failed' });
      });
      if (!live.current) {
        r.cancel();
        return;
      }
      recorder.current = r;
      paused.current = false;
      recordingNow.current = true;
      setPhase({ kind: 'recording', bitrate, paused: false });
    } catch {
      release();
      if (live.current) setPhase({ kind: 'problem', bitrate, problem: 'failed' });
    } finally {
      starting.current = false;
    }
  }

  async function stop() {
    const r = recorder.current;
    if (!r) return;
    recorder.current = null;
    recordingNow.current = false;
    const bitrate = bitrateRef.current;
    setPhase({ kind: 'finishing', bitrate });
    const take = await r.stop();
    release();
    if (!live.current) return;
    if ('problem' in take) setPhase({ kind: 'problem', bitrate, problem: take.problem });
    else setPhase({ kind: 'review', bitrate, take, trimmed: null });
  }

  /** Back to the start: the take dropped, the microphone opened again. */
  function again(bitrate: number) {
    setConfirm(null);
    recorder.current?.cancel();
    recorder.current = null;
    recordingNow.current = false;
    setTrim(false);
    void allow(bitrate);
  }

  function close() {
    setConfirm(null);
    recorder.current?.cancel();
    recorder.current = null;
    release();
    onClose();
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

  // Sized as the field shows it once kept: one unit, MB.
  const size = (n: number) =>
    (n < MB / 10
      ? t('coach.library.guide.underTenth')
      : t('coach.library.guide.megabytes', { size: (n / MB).toFixed(1) })
    ).replace(/ /g, '\u00a0');
  const secondsText = (s: number) =>
    new Intl.NumberFormat(lang, {
      style: 'unit',
      unit: 'second',
      unitDisplay: 'long',
      maximumFractionDigits: 1,
    }).format(s);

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

  // What is happening, said once as it changes (the running time is beside it, unspoken).
  let status = '';
  if (phase.kind === 'checking') status = t('coach.library.guide.record.checking');
  else if (phase.kind === 'opening') status = t('coach.library.guide.record.opening');
  else if (phase.kind === 'ready' || phase.kind === 'starting')
    status = t('coach.library.guide.record.ready');
  else if (phase.kind === 'recording')
    status = t(phase.paused ? 'coach.library.guide.record.paused' : 'coach.library.guide.record.recording');
  else if (phase.kind === 'finishing') status = t('coach.library.guide.record.finishing');
  else if (review && chosen)
    status = t(silent ? 'coach.library.guide.record.takeSilent' : 'coach.library.guide.record.take', {
      details: `${clock(chosen.seconds)}, ${size(chosen.blob.size)}`,
    });

  let problem: string | null = null;
  if (phase.kind === 'unsupported') problem = t(`coach.library.guide.record.unsupported.${phase.why}`);
  else if (phase.kind === 'blocked') problem = t(`coach.library.guide.record.blocked.${phase.problem}`);
  else if (phase.kind === 'problem') problem = t(`coach.library.guide.record.${phase.problem}`);
  else if (review && micLost) problem = t('coach.library.guide.record.micLost');
  else if (silent) problem = t('coach.library.guide.record.silent');
  else if (fits) problem = t(`coach.library.guide.record.${fits === 'size' ? 'tooBig' : 'noRoom'}`);

  let trimLine = '';
  if (review && trim) {
    if (review.trimmed === 'working') trimLine = t('coach.library.guide.record.trimming');
    else if (review.trimmed === 'failed') trimLine = t('coach.library.guide.record.trimFailed');
    else if (review.trimmed === review.take) trimLine = t('coach.library.guide.record.nothingToTrim');
    else if (review.trimmed) {
      const b = boundsOf(review.take);
      if (b.kind === 'sound') {
        // Only the side that was trimmed is named (a tenth of a second at least).
        const start = Math.round(b.start * 10) / 10;
        const end = Math.round(Math.max(0, review.take.seconds - b.end) * 10) / 10;
        if (start > 0 && end > 0)
          trimLine = t('coach.library.guide.record.trimmed', {
            start: secondsText(start),
            end: secondsText(end),
          });
        else if (start > 0)
          trimLine = t('coach.library.guide.record.trimmedStart', { start: secondsText(start) });
        else if (end > 0) trimLine = t('coach.library.guide.record.trimmedEnd', { end: secondsText(end) });
        else trimLine = t('coach.library.guide.record.nothingToTrim');
      }
    }
  }

  // From the ask on, the meter holds its place, so the buttons below it never move.
  const showMeter = ['ask', 'opening', 'ready', 'starting', 'recording', 'finishing'].includes(phase.kind);
  const resting = phase.kind !== 'ready' && phase.kind !== 'starting' && phase.kind !== 'recording';

  const alertText = stoppedAtMax && review ? t('coach.library.guide.record.maxReached') : problem;

  // One main button, in one place, whatever it says, so the focus stays on it from step to step.
  let mainButton = null;
  if (phase.kind === 'ask' || phase.kind === 'opening')
    mainButton = (
      <Button
        ref={main}
        variant="secondary"
        loading={phase.kind === 'opening'}
        onClick={() => void allow(phase.bitrate)}
      >
        <UiGlyph name="mic" />
        {t('coach.library.guide.record.allow')}
      </Button>
    );
  else if (phase.kind === 'blocked' || phase.kind === 'problem')
    mainButton = (
      <Button ref={main} variant="secondary" onClick={() => void allow(phase.bitrate)}>
        <UiGlyph name="retry" />
        {t('coach.library.guide.record.tryAgain')}
      </Button>
    );
  else if (phase.kind === 'ready' || phase.kind === 'starting')
    mainButton = (
      <Button
        ref={main}
        variant="secondary"
        loading={phase.kind === 'starting'}
        onClick={() => void record(phase.bitrate)}
      >
        <UiGlyph name="mic" />
        {t('coach.library.guide.record.start')}
      </Button>
    );
  else if (phase.kind === 'recording')
    mainButton = (
      <Button
        ref={main}
        variant="secondary"
        onClick={() => {
          if (phase.paused) recorder.current?.resume();
          else recorder.current?.pause();
          paused.current = !phase.paused;
          setPhase({ ...phase, paused: !phase.paused });
        }}
      >
        <UiGlyph name={phase.paused ? 'mic' : 'pause'} />
        {t(phase.paused ? 'coach.library.guide.record.resume' : 'coach.library.guide.record.pause')}
      </Button>
    );
  else if (phase.kind === 'finishing')
    mainButton = (
      <Button ref={main} variant="secondary" loading>
        {t('coach.library.guide.record.stop')}
      </Button>
    );
  else if (review)
    mainButton = (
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
    );

  return (
    <section className="library-record" aria-labelledby={headingId}>
      <h3 id={headingId} ref={heading} tabIndex={-1} className="library-record-title">
        {t('coach.library.guide.record.title')}
      </h3>
      {(phase.kind === 'ask' || phase.kind === 'opening') && (
        <p className="field-hint">{t('coach.library.guide.record.ask')}</p>
      )}
      {showMeter && (
        <div
          className="library-record-meter"
          aria-hidden="true"
          data-resting={resting || (phase.kind === 'recording' && phase.paused) ? '' : undefined}
        >
          <span ref={fill} className="library-record-meter-fill" />
        </div>
      )}
      <div className="library-record-status">
        <div id={statusId} role="status">
          {status && <p>{status}</p>}
        </div>
        {phase.kind === 'recording' && (
          <>
            {!phase.paused && <span className="library-record-dot" aria-hidden="true" />}
            <span className="library-record-clock" aria-hidden="true" data-testid="record-clock">
              {clock(recorder.current?.seconds() ?? 0)}
            </span>
          </>
        )}
      </div>
      <div aria-live="polite">
        {quiet && <p className="field-hint">{t('coach.library.guide.record.quiet')}</p>}
      </div>
      {review && file && !silent && (
        <>
          <div className="library-actions">
            <Listen key={takeKey(file)} file={file} stored={null} />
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
          <div aria-live="polite">{trimLine && <p className="field-hint">{trimLine}</p>}</div>
        </>
      )}
      <div role="alert">{alertText && <p className="field-error">{alertText}</p>}</div>
      {asking ? (
        <div className="library-record-confirm" role="group" aria-labelledby={confirmId}>
          <p id={confirmId}>
            {t(
              phase.kind === 'recording'
                ? 'coach.library.guide.record.confirmRecording'
                : 'coach.library.guide.record.confirmTake',
            )}
          </p>
          <div className="library-actions">
            <Button
              ref={goBack}
              variant="secondary"
              onClick={() => {
                setConfirm(null);
                requestAnimationFrame(() => main.current?.focus());
              }}
            >
              {t('coach.library.guide.record.goBack')}
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                if (asking === 'close') close();
                else again(bitrateRef.current);
              }}
            >
              {t('coach.library.guide.record.drop')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="library-actions">
          {mainButton}
          {phase.kind === 'recording' && (
            <Button variant="secondary" onClick={() => void stop()}>
              <UiGlyph name="stop" />
              {t('coach.library.guide.record.stop')}
            </Button>
          )}
          {review && (
            <Button
              variant="quiet"
              onClick={() => {
                if (atStake) setConfirm('again');
                else again(bitrateRef.current);
              }}
            >
              {t('coach.library.guide.record.again')}
            </Button>
          )}
          <Button
            variant="quiet"
            onClick={() => {
              if (atStake) setConfirm('close');
              else close();
            }}
          >
            {t('coach.library.guide.record.close')}
          </Button>
        </div>
      )}
      {busy && <p className="field-hint">{t('coach.library.guide.record.keepFirst')}</p>}
      {phase.kind !== 'unsupported' && (
        <details className="library-record-tips">
          <summary>{t('coach.library.guide.record.tipsTitle')}</summary>
          <ul>
            {(['room', 'distance', 'level', 'pace', 'test'] as const).map((k) => (
              <li key={k}>{t(`coach.library.guide.record.tips.${k}`)}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
