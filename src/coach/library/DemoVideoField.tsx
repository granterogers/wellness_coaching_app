import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import { clock } from '@/shared/guide';
import { demoRoom } from '@/shared/demoVideo';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { formatBytes } from '../usage/limits';
import { useVideoSpace, videoUrl, type NewVideo } from './data';
import type { EncodeProblem } from './encodeVideo';

type Problem = Exclude<EncodeProblem, 'cancelled'>;

/**
 * The practice's demo video (DECISIONS 2026-12-29): none (add one), the one it has (watch it,
 * replace it, take it away), or a new clip, made smaller here as soon as it is chosen (with its
 * progress and a Stop), then watched from the device and uploaded on save. The original never
 * leaves the computer, and nothing goes up that couldn't be kept: a clip over 3 minutes, over
 * 30 MB once made smaller, or bigger than the room left is turned away before it is encoded.
 */
export function DemoVideoField({
  stored,
  video,
  coachId,
  onChoose,
  onRemove,
  onKeep,
  onEncoding,
}: {
  stored: string | null;
  video: NewVideo | null;
  coachId: string | null;
  onChoose: (v: NewVideo | null) => void;
  onRemove: () => void;
  /** Drop the new clip and keep the stored video. */
  onKeep: () => void;
  /** A clip is being made smaller: the form waits for it before saving. */
  onEncoding: (encoding: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = formatLocale(i18n.language);
  const input = useRef<HTMLInputElement>(null);
  const statusId = useId();
  const space = useVideoSpace();
  const [problem, setProblem] = useState<Problem | null>(null);
  // The clip being encoded: its progress (null while it is read) and the way to stop it.
  const [busy, setBusy] = useState<{ share: number | null; stop: AbortController } | null>(null);
  const has = video !== null || stored !== null;

  // Leaving the page stops an encoding under way.
  const current = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      current.current?.abort();
    },
    [],
  );

  async function choose(file: File, coach: string) {
    current.current?.abort();
    const stop = new AbortController();
    current.current = stop;
    setProblem(null);
    setBusy({ share: null, stop });
    onEncoding(true);
    // The room left as the database counts it; unknown (null) leaves the upload to say.
    const room = space.data ? demoRoom(space.data.used, space.data.cap) : null;
    let answer: Awaited<ReturnType<typeof import('./encodeVideo').encodeDemoVideo>>;
    try {
      const { encodeDemoVideo } = await import('./encodeVideo');
      answer = await encodeDemoVideo(file, {
        room,
        signal: stop.signal,
        onProgress: (share) => {
          if (current.current === stop) setBusy({ share, stop });
        },
      });
    } catch {
      // The encoder's code didn't load (offline, or a new release).
      answer = { problem: 'failed' };
    }
    if (current.current !== stop) return;
    current.current = null;
    setBusy(null);
    onEncoding(false);
    if ('problem' in answer) {
      if (answer.problem !== 'cancelled') setProblem(answer.problem);
      return;
    }
    onChoose({ blob: answer.blob, path: `${coach}/${crypto.randomUUID()}.mp4`, seconds: answer.seconds });
  }
  const stopEncoding = () => {
    const stop = current.current;
    if (!stop) return;
    current.current = null;
    stop.abort();
    setBusy(null);
    onEncoding(false);
  };

  const size = (n: number) => formatBytes(n, lang);
  let status: string;
  if (busy)
    status =
      busy.share === null
        ? t('coach.library.guide.videoReading')
        : t('coach.library.guide.videoEncoding', { percent: Math.floor(busy.share * 100) });
  else if (video)
    status = t('coach.library.guide.videoNew', {
      details: `${clock(video.seconds)}, ${size(video.blob.size)}`,
    });
  else status = t(stored ? 'coach.library.guide.videoKept' : 'coach.library.guide.videoNone');

  return (
    <fieldset className="library-recording library-video library-wide" aria-describedby={statusId}>
      <legend className="field-label">{t('coach.library.guide.video')}</legend>
      <p className="field-hint">{t('coach.library.guide.videoHint')}</p>
      {space.data && (
        <p className="field-hint">
          {t('coach.library.guide.videoSpace', { used: size(space.data.used), cap: size(space.data.cap) })}
        </p>
      )}
      <p id={statusId} className="library-recording-now" role="status">
        {status}
      </p>
      {busy && (
        <progress
          className="library-video-progress"
          max={1}
          value={busy.share ?? undefined}
          aria-label={t('coach.library.guide.video')}
        />
      )}
      {has && !busy && <Watch key={video?.path ?? stored ?? ''} blob={video?.blob ?? null} stored={stored} />}
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        accept="video/*"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file || !coachId) return;
          void choose(file, coachId);
        }}
      />
      <div className="library-actions">
        {busy ? (
          <Button variant="secondary" onClick={stopEncoding}>
            {t('coach.library.guide.cancelVideo')}
          </Button>
        ) : (
          <Button
            variant="secondary"
            disabled={!coachId}
            onClick={() => {
              input.current?.click();
            }}
          >
            {t(has ? 'coach.library.guide.replaceVideo' : 'coach.library.guide.addVideo')}
          </Button>
        )}
        {video && stored && !busy && (
          <Button
            variant="quiet"
            onClick={() => {
              setProblem(null);
              onKeep();
            }}
          >
            {t('coach.library.guide.keepVideo')}
          </Button>
        )}
        {has && !busy && (
          <Button
            variant="quiet"
            onClick={() => {
              setProblem(null);
              onRemove();
            }}
          >
            {t('coach.library.guide.removeVideo')}
          </Button>
        )}
      </div>
      <p className="field-error" role="alert">
        {problem && t(`coach.library.guide.videoProblem.${problem}`)}
      </p>
    </fieldset>
  );
}

/**
 * Watch the demo video here, as clients will see it: the new clip from the device at once, or the
 * stored one by a short link once Watch is pressed (so opening the form downloads nothing).
 */
function Watch({ blob, stored }: { blob: Blob | null; stored: string | null }) {
  const { t } = useTranslation();
  const el = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  // The new clip plays from the device; its URL is let go with it.
  useEffect(() => {
    const video = el.current;
    if (!blob || !video) return;
    const url = URL.createObjectURL(blob);
    video.src = url;
    return () => {
      video.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  if (blob || src)
    return (
      // eslint-disable-next-line jsx-a11y/media-has-caption -- the coach's own clip, before it is saved: there are no captions yet
      <video
        ref={el}
        className="library-video-player"
        {...(blob ? {} : { src: src ?? undefined })}
        controls
        playsInline
        // The new clip is on the device already: read it whole; a stored one only its header.
        preload={blob ? 'auto' : 'metadata'}
        aria-label={t('coach.library.guide.video')}
        onError={() => {
          // A stored file's link lasts ten minutes: after a failure it is signed afresh.
          if (blob) return;
          setSrc(null);
          setState('failed');
        }}
      />
    );
  return (
    <div className="library-actions">
      <Button
        variant="secondary"
        className="library-listen"
        loading={state === 'loading'}
        onClick={() => {
          if (!stored || state === 'loading') return;
          setState('loading');
          void videoUrl(stored).then((url) => {
            setSrc(url);
            setState(url ? 'idle' : 'failed');
          });
        }}
      >
        <UiGlyph name="play" />
        {t('coach.library.guide.watchVideo')}
      </Button>
      {state === 'failed' && (
        <span className="field-error" role="alert">
          {t('coach.library.guide.watchFailed')}
        </span>
      )}
    </div>
  );
}
