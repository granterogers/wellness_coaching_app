import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { player } from '@/adapters/player';
import { holdScreen } from '@/adapters/wakeLock';
import { UiGlyph } from '@/ui/Glyph';
import { forgetDemoVideo, loadDemoVideo, type DemoVideo } from './demoVideo';

/** `share`: how much of the download has come (0 to 1), or null while that isn't known. */
type Load = { kind: 'idle' } | { kind: 'loading'; share: number | null } | { kind: 'cantPlay' } | DemoVideo;

/** MediaError.MEDIA_ERR_DECODE: the file arrived but won't decode. */
const MEDIA_ERR_DECODE = 3;

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Whether this browser says it can play the app's videos (H.264 and AAC in MP4) at all, asked before
 * anything downloads. Every browser the app supports says yes; one that says no is told so plainly,
 * at no cost to the coach's allowance.
 */
export function canPlayDemo(): boolean {
  if (typeof document === 'undefined') return false;
  return document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') !== '';
}

/**
 * The coach's demo video of the practice (DECISIONS 2026-12-29). A quiet row ("Watch how") until it
 * is tapped: nothing is downloaded before. Then the row itself says it is getting the video, its ring
 * filling as the download comes in, and the video, kept on this device, opens in the sheet as wide as
 * the screen, with the browser's own controls and the sound on (the tap asked for it). Under reduced
 * motion it waits on its first frame for a tap on Play. Offline, a video already kept plays; one not
 * kept says it needs a connection the first time. Focus follows: the tapped row gives way to the
 * video, or to the line that says why there is none.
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
  const status = useRef<HTMLParagraphElement>(null);
  // Whether a kept copy that wouldn't decode was already let go of this time (only once: a second
  // failure isn't the copy's).
  const forgotten = useRef(false);

  const loading = state.kind === 'loading';
  useEffect(() => {
    if (!loading) return;
    let live = true;
    void loadDemoVideo(practiceId, videoPath, (share) => {
      if (live) setState((s) => (s.kind === 'loading' ? { kind: 'loading', share } : s));
    }).then((r) => {
      if (live) setState(r);
      else if (r.kind === 'ready') URL.revokeObjectURL(r.url);
    });
    return () => {
      live = false;
    };
  }, [loading, practiceId, videoPath]);

  // There's none now, or none this device can play: the tapped row has gone, so the line saying so
  // takes the focus it had. (Every state past idle comes from a tap on the row.) In the same commit
  // that removes the row, so focus never drops to the page between the two, even for a frame.
  const gone = state.kind === 'none' || state.kind === 'cantPlay';
  useLayoutEffect(() => {
    if (gone) status.current?.focus();
  }, [gone]);

  const url = state.kind === 'ready' ? state.url : null;
  // In the commit that adds the video, so it never exists without its listeners (a play can't slip
  // past them) and the focus moves from the row as the row goes.
  useLayoutEffect(() => {
    const el = video.current;
    if (!url || !el) return;
    let release: (() => void) | null = null;
    const audio = player();
    const on = () => {
      // One thing at a time: a recording playing pauses (its button follows).
      audio?.pause();
      release ??= holdScreen();
    };
    const off = () => {
      release?.();
      release = null;
    };
    // …and the other way round: a recording started pauses the video.
    const recording = () => {
      el.pause();
    };
    el.addEventListener('play', on);
    el.addEventListener('pause', off);
    el.addEventListener('ended', off);
    audio?.addEventListener('play', recording);
    el.src = url;
    // The row that was tapped has gone: the video takes its focus.
    el.focus({ preventScroll: true });
    if (!reducedMotion()) {
      // A refusal (the tap's permission spent on the download) just leaves Play for a tap.
      const started: unknown = el.play();
      if (started instanceof Promise) started.catch(() => undefined);
    }
    return () => {
      el.removeEventListener('play', on);
      el.removeEventListener('pause', off);
      el.removeEventListener('ended', off);
      audio?.removeEventListener('play', recording);
      off();
      el.pause();
      el.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [url]);

  const message =
    state.kind === 'offline'
      ? t('guide.videoOffline')
      : state.kind === 'failed'
        ? t('guide.videoFailed')
        : state.kind === 'cantPlay'
          ? t('guide.videoCantPlay')
          : state.kind === 'none'
            ? t('guide.videoNone')
            : '';
  const retry = state.kind === 'offline' || state.kind === 'failed';
  const share = state.kind === 'loading' ? state.share : null;
  const label = loading ? t('guide.videoLoading') : retry ? t('guide.tryAgain') : t('guide.watch');
  return (
    <section className="guide-video" aria-label={t('guide.video')} aria-busy={loading || undefined}>
      {url ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- no captions yet (a follow-up, DECISIONS 2026-12-29); the practice's written steps are in the sheet beneath
        <video
          ref={video}
          className="guide-video-player"
          controls
          playsInline
          preload="auto"
          aria-label={t('guide.videoNamed', { title })}
          data-vaul-no-drag=""
          onError={(e) => {
            // A kept copy that won't decode goes (once), so Try again downloads it afresh; any other
            // failure leaves it, as it isn't the copy's fault.
            if (e.currentTarget.error?.code === MEDIA_ERR_DECODE && !forgotten.current) {
              forgotten.current = true;
              void forgetDemoVideo(videoPath);
            }
            setState({ kind: 'failed' });
          }}
        />
      ) : gone ? null : (
        <button
          type="button"
          className="guide-video-start"
          aria-describedby={message ? statusId : undefined}
          aria-disabled={loading || undefined}
          aria-label={loading || retry ? label : t('guide.watchNamed', { title })}
          onClick={() => {
            if (loading) return;
            setState(canPlayDemo() ? { kind: 'loading', share: null } : { kind: 'cantPlay' });
          }}
        >
          <span className="guide-video-mark" aria-hidden="true">
            {loading ? <Ring share={share} /> : <UiGlyph name={retry ? 'retry' : 'play'} />}
          </span>
          <span>{label}</span>
        </button>
      )}
      <p id={statusId} ref={status} className="guide-status" role="status" tabIndex={gone ? -1 : undefined}>
        {message}
      </p>
    </section>
  );
}

/** How much of the download has come, as a ring filling clockwise; a soft shimmer while unknown. */
function Ring({ share }: { share: number | null }) {
  return (
    <svg viewBox="0 0 24 24" className="guide-video-ring" data-unknown={share === null || undefined}>
      <circle cx="12" cy="12" r="9" pathLength={100} className="guide-video-ring-track" />
      {share !== null && (
        <circle
          cx="12"
          cy="12"
          r="9"
          pathLength={100}
          className="guide-video-ring-fill"
          strokeDasharray="100"
          strokeDashoffset={String(100 - Math.round(share * 100))}
        />
      )}
    </svg>
  );
}
