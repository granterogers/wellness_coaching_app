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
import { loadRecording, type Recording } from './recording';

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
    pause: () => {
      setRun('paused');
    },
    reset: () => {
      banked.current = 0;
      setElapsed(0);
      setRun('idle');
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
  reset,
  label,
}: {
  run: Run;
  start: () => void;
  pause: () => void;
  reset: () => void;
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
        <Button variant="quiet" onClick={reset}>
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
    <section className="guide-timer" aria-label={t('guide.breath.in')}>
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
      <p className="guide-sub">
        {watch.run === 'idle' || watch.run === 'done'
          ? null
          : t('guide.breathCount', { count: Math.min(moment.breaths + 1, total), total })}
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
    <section className="guide-timer" aria-label={t('guide.left', { time: clock(totalSec) })}>
      <p className="countdown" data-run={watch.run} aria-hidden="true">
        {clock(left)}
      </p>
      <p className="guide-status" aria-live="polite">
        {watch.run === 'done'
          ? t('guide.finished')
          : t('guide.left', { time: clock(watch.run === 'running' ? minuteLeft * 60 : left) })}
      </p>
      <Controls {...watch} label={t('today.startNamed', { title })} />
    </section>
  );
}

/** The coach's recording: fetched (or taken from this device) when asked for, then played. */
export function RecordingPlayer({
  practiceId,
  audioPath,
  title,
  autostart = false,
}: {
  practiceId: string;
  audioPath: string;
  title: string;
  autostart?: boolean;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<Recording | { kind: 'idle' } | { kind: 'loading' }>(
    autostart ? { kind: 'loading' } : { kind: 'idle' },
  );
  const audio = useRef<HTMLAudioElement>(null);
  const statusId = useId();
  const play = useRef(autostart);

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
    if (!url) return;
    // iOS may want a tap on play.
    if (play.current) {
      // Older browsers (and jsdom) return nothing at all.
      const started: unknown = audio.current?.play();
      if (started instanceof Promise) started.catch(() => undefined);
    }
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [url]);

  // The screen stays on while it plays.
  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    let release: (() => void) | null = null;
    const on = () => {
      release ??= holdScreen();
    };
    const off = () => {
      release?.();
      release = null;
    };
    el.addEventListener('play', on);
    el.addEventListener('pause', off);
    el.addEventListener('ended', off);
    return () => {
      el.removeEventListener('play', on);
      el.removeEventListener('pause', off);
      el.removeEventListener('ended', off);
      off();
    };
  }, [url]);

  const message =
    state.kind === 'loading'
      ? t('guide.loading')
      : state.kind === 'offline'
        ? t('guide.offline')
        : state.kind === 'failed'
          ? t('guide.failed')
          : null;
  if (state.kind === 'none') return null;
  return (
    <section className="guide-recording" aria-label={t('guide.recording')}>
      {url ? (
        // A recording of speech: its words are the coach's, written in the practice's instructions.
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <audio ref={audio} className="guide-audio" src={url} controls preload="auto" />
      ) : state.kind === 'idle' ? (
        <Button
          variant="secondary"
          aria-label={`${t('guide.listen')}: ${title}`}
          onClick={() => {
            play.current = true;
            setState({ kind: 'loading' });
          }}
        >
          <UiGlyph name="play" />
          <span>{t('guide.listen')}</span>
        </Button>
      ) : null}
      {message && (
        <p id={statusId} className="guide-status" role="status">
          {message}
        </p>
      )}
      {(state.kind === 'offline' || state.kind === 'failed') && (
        <Button
          variant="quiet"
          aria-describedby={statusId}
          onClick={() => {
            setState({ kind: 'loading' });
          }}
        >
          {t('guide.tryAgain')}
        </Button>
      )}
    </section>
  );
}

/** Why it helps, and the studies behind it, in the reader's language (English when there is no Spanish). */
export function Benefits({ guide, language }: { guide: GuideData; language: string }) {
  const { t } = useTranslation();
  const text = (language.startsWith('es') ? guide.benefits_es : '') || guide.benefits_en;
  if (!text.trim() && guide.research.length === 0) return null;
  return (
    <section className="sheet-section guide-why" aria-label={t('guide.why')}>
      <h3 className="guide-heading">{t('guide.why')}</h3>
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
  return (
    <>
      <Illustration name={guide.illustration} className="guide-illustration" />
      {guide.audio_path && (
        <RecordingPlayer
          practiceId={practiceId}
          audioPath={guide.audio_path}
          title={title}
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
