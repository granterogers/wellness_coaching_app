import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  breathAt,
  breathsIn,
  clock,
  countdownAt,
  type BreathPattern,
  type Guide as GuideData,
  type Phase,
} from '@/shared/guide';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { Illustration } from '@/ui/Illustration';
import { webHaptics } from '@/adapters/haptics';
import { holdScreen } from '@/adapters/wakeLock';
import { chime, prepareChime } from '@/adapters/chime';
import { player, stopPlayer, unlockPlayer } from '@/adapters/player';
import { forgetRecording, loadRecording, type Recording } from './recording';

/** Breaths when the practice gives no length. */
const DEFAULT_BREATHS = 10;
const TICK_MS = 200;

type Run = 'idle' | 'running' | 'paused' | 'done';

/**
 * A clock that can pause: elapsed time is what has run, measured from the monotonic clock, so a
 * page hidden for a while (or a slow timer) never loses or gains time.
 */
function useStopwatch(autostart: boolean, onTick: (elapsedMs: number) => boolean) {
  const [run, setRun] = useState<Run>(autostart ? 'running' : 'idle');
  const [elapsed, setElapsed] = useState(0);
  const banked = useRef(0);
  const since = useRef(0);
  const tick = useRef(onTick);
  useEffect(() => {
    tick.current = onTick;
  });

  useEffect(() => {
    if (run !== 'running') return;
    since.current = performance.now();
    const release = holdScreen();
    const id = setInterval(() => {
      const now = banked.current + performance.now() - since.current;
      setElapsed(now);
      if (tick.current(now)) {
        // Ended: stop at once, so the end (and its chime) comes once, whatever React does next.
        clearInterval(id);
        setRun('done'); // the cleanup banks the time run
      }
    }, TICK_MS);
    return () => {
      clearInterval(id);
      release();
      banked.current += performance.now() - since.current;
    };
  }, [run]);

  return {
    run,
    elapsed,
    start: () => {
      prepareChime();
      if (run === 'done' || run === 'idle') {
        banked.current = 0;
        setElapsed(0);
      }
      setRun('running');
    },
    /** From the top, running. */
    restart: () => {
      prepareChime();
      banked.current = 0;
      setElapsed(0);
      setRun('running');
    },
    pause: () => {
      setRun('paused');
    },
  };
}

function finish() {
  chime();
  webHaptics.tick();
}

function Controls({
  run,
  start,
  pause,
  restart,
  label,
}: {
  run: Run;
  start: () => void;
  pause: () => void;
  restart: () => void;
  label: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="guide-controls">
      {run === 'running' ? (
        <Button variant="secondary" onClick={pause}>
          <UiGlyph name="pause" />
          <span>{t('guide.pause')}</span>
        </Button>
      ) : run === 'done' ? (
        <Button variant="secondary" onClick={start}>
          <UiGlyph name="play" />
          <span>{t('guide.again')}</span>
        </Button>
      ) : (
        <Button variant="secondary" onClick={start} aria-label={run === 'idle' ? label : undefined}>
          <UiGlyph name="play" />
          <span>{run === 'paused' ? t('guide.resume') : t('today.start')}</span>
        </Button>
      )}
      {run === 'paused' && (
        <Button
          variant="quiet"
          onClick={(e) => {
            // Back to the start and running at once; focus to the main button, as this one goes.
            const main = e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('.btn');
            restart();
            main?.focus();
          }}
        >
          {t('guide.again')}
        </Button>
      )}
    </div>
  );
}

/** A breath pacer: a circle that grows on the in-breath and settles on the out-breath. */
export function BreathPacer({
  pattern,
  minutes,
  title,
  autostart = false,
}: {
  pattern: BreathPattern;
  minutes: number | null;
  title: string;
  autostart?: boolean;
}) {
  const { t } = useTranslation();
  const total = minutes ? breathsIn(pattern, minutes) : DEFAULT_BREATHS;
  const cycleMs = (pattern[0] + pattern[1] + pattern[2] + pattern[3]) * 1000;
  const watch = useStopwatch(autostart, (ms) => {
    if (ms < total * cycleMs) return false;
    finish();
    return true;
  });
  const moment = breathAt(pattern, watch.elapsed);
  const phase: Phase | null = watch.run === 'running' || watch.run === 'paused' ? moment.phase : null;
  const seconds = { in: pattern[0], holdIn: pattern[1], out: pattern[2], holdOut: pattern[3] };
  const parts = (['in', 'holdIn', 'out', 'holdOut'] as const)
    .filter((p) => seconds[p] > 0)
    .map((p) => `${t(`guide.breath.${p}`)} ${seconds[p]}`);
  return (
    <section className="guide-timer" data-run={watch.run} aria-label={t('guide.pacer')}>
      <div
        className="pacer"
        data-phase={phase ?? undefined}
        data-run={watch.run}
        style={{ ['--phase-s' as string]: `${phase ? seconds[phase] : 0}s` }}
        aria-hidden="true"
      >
        <span className="pacer-ring" />
        <span className="pacer-disc" />
        <span className="pacer-count">{phase ? moment.left : null}</span>
      </div>
      <p className="guide-status" aria-live="polite">
        {watch.run === 'done'
          ? t('guide.breathsDone', { count: total })
          : phase
            ? t(`guide.breath.${phase}`)
            : parts.join(' · ')}
      </p>
      {/* Always there (empty before Start and after the end), so Start doesn't move the buttons. */}
      <p className="guide-sub">
        {(watch.run === 'running' || watch.run === 'paused') &&
          t('guide.breathCount', { count: Math.min(moment.breaths + 1, total), total })}
      </p>
      <Controls {...watch} label={t('today.startNamed', { title })} />
    </section>
  );
}

/** A countdown for the practice's length. */
export function Countdown({
  minutes,
  title,
  autostart = false,
}: {
  minutes: number;
  title: string;
  autostart?: boolean;
}) {
  const { t } = useTranslation();
  const totalSec = minutes * 60;
  const watch = useStopwatch(autostart, (ms) => {
    if (!countdownAt(totalSec, ms).done) return false;
    finish();
    return true;
  });
  const { left } = countdownAt(totalSec, watch.elapsed);
  // Announced once a minute (and at the end), never every second.
  const minuteLeft = Math.ceil(left / 60);
  return (
    <section className="guide-timer" data-run={watch.run} aria-label={t('guide.timer')}>
      <p className="countdown" data-run={watch.run} aria-hidden="true">
        {clock(left)}
      </p>
      {/* The clock above is what's seen; a screen reader hears the time a minute at a time (said as
          each minute begins), and everyone sees the end. */}
      <p className={watch.run === 'done' ? 'guide-status' : 'sr-only'} aria-live="polite">
        {watch.run === 'done'
          ? t('guide.finished')
          : t('guide.left', { time: clock(watch.run === 'running' ? minuteLeft * 60 : left) })}
      </p>
      <Controls {...watch} label={t('today.startNamed', { title })} />
    </section>
  );
}

type Load = Recording | { kind: 'idle' } | { kind: 'loading' };

/**
 * The coach's recording: fetched (or taken from this device) when asked for, then played on the one
 * audio element (`src/adapters/player.ts`) under the app's own controls: Listen / Pause / Carry on,
 * a track to move through it, and the time. The button stays where it is whatever happens, so focus
 * never drops; what is happening is said in a status line that is always there.
 */
export function RecordingPlayer({
  practiceId,
  audioPath,
  title,
  minutes = null,
  autostart = false,
}: {
  practiceId: string;
  audioPath: string;
  title: string;
  /** The practice's length: the track's end until the file says its own. */
  minutes?: number | null;
  autostart?: boolean;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<Load>(autostart ? { kind: 'loading' } : { kind: 'idle' });
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const statusId = useId();
  const wanted = useRef(autostart);

  useEffect(() => {
    if (state.kind !== 'loading') return;
    let live = true;
    void loadRecording(practiceId, audioPath).then((r) => {
      if (live) setState(r);
      else if (r.kind === 'ready') URL.revokeObjectURL(r.url);
    });
    return () => {
      live = false;
    };
  }, [state.kind, practiceId, audioPath]);

  const url = state.kind === 'ready' ? state.url : null;
  useEffect(() => {
    const el = player();
    if (!url || !el) return;
    let release: (() => void) | null = null;
    const on = () => {
      setPlaying(true);
      release ??= holdScreen(); // the screen stays on while it plays
    };
    const off = () => {
      setPlaying(false);
      release?.();
      release = null;
    };
    const time = () => {
      setAt(el.currentTime);
    };
    const meta = () => {
      setLength(Number.isFinite(el.duration) ? el.duration : 0);
    };
    const ended = () => {
      off();
      setAt(0);
    };
    // A file that won't play: say so, offer Try again, and let go of the kept copy so the next try
    // downloads it afresh (never the button saying Pause over silence, the screen held awake).
    const failed = () => {
      if (!el.getAttribute('src')) return;
      off();
      wanted.current = false;
      void forgetRecording(audioPath);
      setState({ kind: 'failed' });
    };
    el.addEventListener('play', on);
    el.addEventListener('pause', off);
    el.addEventListener('ended', ended);
    el.addEventListener('timeupdate', time);
    el.addEventListener('loadedmetadata', meta);
    el.addEventListener('durationchange', meta);
    el.addEventListener('error', failed);
    el.src = url;
    if (wanted.current) {
      // Older browsers (and jsdom) return nothing at all; a refusal just leaves it paused.
      const started: unknown = el.play();
      if (started instanceof Promise) started.catch(() => undefined);
    }
    return () => {
      el.removeEventListener('play', on);
      el.removeEventListener('pause', off);
      el.removeEventListener('ended', ended);
      el.removeEventListener('timeupdate', time);
      el.removeEventListener('loadedmetadata', meta);
      el.removeEventListener('durationchange', meta);
      el.removeEventListener('error', failed);
      off();
      stopPlayer();
      URL.revokeObjectURL(url);
    };
  }, [url, audioPath]);

  const message =
    state.kind === 'loading'
      ? t('guide.loading')
      : state.kind === 'offline'
        ? t('guide.offline')
        : state.kind === 'failed'
          ? t('guide.failed')
          : '';
  if (state.kind === 'none') return null;
  const retry = state.kind === 'offline' || state.kind === 'failed';
  const label = retry
    ? t('guide.tryAgain')
    : playing
      ? t('guide.pause')
      : at > 0
        ? t('guide.resume')
        : t('guide.listen');
  // Everything is there from the first frame, so nothing moves under a finger as the file arrives.
  const total = length || (minutes ?? 0) * 60;
  // The track, the point and the time all go by the whole second the range holds, so the fill
  // ends under the point's centre (inset by half the point at either end, as the browser draws it)
  // and the time beside it agrees.
  const atSecond = Math.round(at);
  const played = total > 0 ? Math.min(1, atSecond / Math.max(1, Math.round(total))) : 0;
  return (
    <section
      className="guide-recording"
      aria-label={t('guide.recording')}
      aria-busy={state.kind === 'loading' || undefined}
    >
      <Button
        variant="secondary"
        aria-label={playing || retry ? undefined : `${label}: ${title}`}
        aria-describedby={message ? statusId : undefined}
        onClick={() => {
          const el = player();
          if (state.kind === 'loading') return;
          if (url && el) {
            if (playing) {
              el.pause();
              return;
            }
            const started: unknown = el.play();
            if (started instanceof Promise) started.catch(() => undefined);
            return;
          }
          // Within the tap, so iOS lets it play once the download arrives.
          unlockPlayer();
          wanted.current = true;
          setState({ kind: 'loading' });
        }}
      >
        <UiGlyph name={retry ? 'retry' : playing ? 'pause' : 'play'} />
        <span>{label}</span>
      </Button>
      <div className="guide-track">
        <input
          type="range"
          className="guide-seek"
          min={0}
          max={Math.max(1, Math.round(total))}
          step={1}
          value={atSecond}
          disabled={!url}
          aria-label={t('guide.position')}
          aria-valuetext={t('guide.playedOf', { at: clock(atSecond), total: clock(total) })}
          style={{ ['--played' as string]: String(played) }}
          data-vaul-no-drag=""
          onChange={(e) => {
            const el = player();
            if (el) el.currentTime = Number(e.currentTarget.value);
            setAt(Number(e.currentTarget.value));
          }}
        />
        <p className="guide-time" aria-hidden="true">
          <span>{clock(atSecond)}</span>
          <span>{clock(total)}</span>
        </p>
      </div>
      {/* Always there, on a line of its own (so nothing moves when it fills), and always in the
          accessibility tree, so a change is announced. */}
      <p id={statusId} className="guide-status" role="status">
        {message}
      </p>
    </section>
  );
}

/** Why it helps, and the studies behind it, in the reader's language (English when there is no Spanish). */
export function Benefits({ guide, language }: { guide: GuideData; language: string }) {
  const { t } = useTranslation();
  const headingId = useId();
  const text = (language.startsWith('es') ? guide.benefits_es : '') || guide.benefits_en;
  if (!text.trim() && guide.research.length === 0) return null;
  return (
    <section className="sheet-section guide-why" aria-labelledby={headingId}>
      <h3 id={headingId} className="guide-heading">
        {t('guide.why')}
      </h3>
      {text.trim() && <p className="sheet-body">{text}</p>}
      {guide.research.length > 0 && (
        <>
          <h3 className="guide-heading">{t('guide.studies')}</h3>
          <ul className="guide-studies">
            {guide.research.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title} <span className="sr-only">{t('guide.newTab')}</span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** The practice itself: its drawing, then what to start (a recording first, else its timer). */
export function GuideTop({
  guide,
  practiceId,
  minutes,
  title,
  autostart,
}: {
  guide: GuideData;
  practiceId: string;
  minutes: number | null;
  title: string;
  autostart: boolean;
}) {
  const audioFirst = guide.audio_path !== null;
  const pacer = guide.timer === 'breath' && guide.breath !== null;
  return (
    <>
      {/* A breath pacer is the picture itself: a drawing above it would push the ways to log the
          practice out of view. */}
      {!pacer && <Illustration name={guide.illustration} className="guide-illustration" fit />}
      {guide.audio_path && (
        <RecordingPlayer
          practiceId={practiceId}
          audioPath={guide.audio_path}
          title={title}
          minutes={minutes}
          autostart={autostart}
        />
      )}
      {guide.timer === 'breath' && guide.breath && (
        <BreathPacer
          pattern={guide.breath}
          minutes={minutes}
          title={title}
          autostart={autostart && !audioFirst}
        />
      )}
      {guide.timer === 'countdown' && minutes !== null && minutes > 0 && (
        <Countdown minutes={minutes} title={title} autostart={autostart && !audioFirst} />
      )}
    </>
  );
}
