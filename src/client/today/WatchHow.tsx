import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { player } from '@/adapters/player';
import { holdScreen } from '@/adapters/wakeLock';
import { UiGlyph } from '@/ui/Glyph';
import { forgetDemoVideo, loadDemoVideo, type DemoVideo } from './demoVideo';

type Load = { kind: 'idle' } | { kind: 'loading' } | DemoVideo;

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The coach's demo video of the practice (DECISIONS 2026-12-29). Nothing is downloaded until
 * "Watch how" is tapped: then the video comes once, is kept on this device, and plays in the
 * sheet, as wide as the screen, with the browser's own controls and the sound on (the tap asked
 * for it). Under reduced motion it waits on its first frame for a tap on Play. Offline, a video
 * already kept plays; one not kept says it needs a connection the first time.
 */
export function WatchHow({
  practiceId,
  videoPath,
  title,
}: {
  practiceId: string;
  videoPath: string;
  title: string;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<Load>({ kind: 'idle' });
  const statusId = useId();
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (state.kind !== 'loading') return;
    let live = true;
    void loadDemoVideo(practiceId, videoPath).then((r) => {
      if (live) setState(r);
      else if (r.kind === 'ready') URL.revokeObjectURL(r.url);
    });
    return () => {
      live = false;
    };
  }, [state.kind, practiceId, videoPath]);

  const url = state.kind === 'ready' ? state.url : null;
  useEffect(() => {
    const el = video.current;
    if (!url || !el) return;
    let release: (() => void) | null = null;
    const on = () => {
      // One thing at a time: a recording playing pauses (its button follows).
      player()?.pause();
      release ??= holdScreen();
    };
    const off = () => {
      release?.();
      release = null;
    };
    el.addEventListener('play', on);
    el.addEventListener('pause', off);
    el.addEventListener('ended', off);
    el.src = url;
    if (!reducedMotion()) {
      // A refusal (the tap's permission spent on the download) just leaves Play for a tap.
      const started: unknown = el.play();
      if (started instanceof Promise) started.catch(() => undefined);
    }
    return () => {
      el.removeEventListener('play', on);
      el.removeEventListener('pause', off);
      el.removeEventListener('ended', off);
      off();
      el.pause();
      el.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [url]);

  if (state.kind === 'none') return null;
  const message =
    state.kind === 'loading'
      ? t('guide.videoLoading')
      : state.kind === 'offline'
        ? t('guide.videoOffline')
        : state.kind === 'failed'
          ? t('guide.videoFailed')
          : '';
  const retry = state.kind === 'offline' || state.kind === 'failed';
  return (
    <section
      className="guide-video"
      aria-label={t('guide.video')}
      aria-busy={state.kind === 'loading' || undefined}
    >
      {url ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- the coach shows the practice; its words are the instructions beneath
        <video
          ref={video}
          className="guide-video-player"
          controls
          playsInline
          preload="auto"
          aria-label={t('guide.videoNamed', { title })}
          data-vaul-no-drag=""
          onError={() => {
            // A kept copy that won't play goes, so Try again downloads it afresh.
            void forgetDemoVideo(videoPath);
            setState({ kind: 'failed' });
          }}
        />
      ) : (
        <button
          type="button"
          className="guide-video-start"
          aria-describedby={message ? statusId : undefined}
          aria-label={retry ? t('guide.tryAgain') : t('guide.watchNamed', { title })}
          onClick={() => {
            if (state.kind !== 'loading') setState({ kind: 'loading' });
          }}
        >
          <span className="guide-video-mark" aria-hidden="true">
            <UiGlyph name="play" />
          </span>
          <span>{retry ? t('guide.tryAgain') : t('guide.watch')}</span>
        </button>
      )}
      <p id={statusId} className="guide-status" role="status">
        {message}
      </p>
    </section>
  );
}
