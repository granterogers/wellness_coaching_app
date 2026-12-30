import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import { clock } from '@/shared/guide';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { formatBytes } from '../usage/limits';
import { roomOf, useVideoSpace, videoFacts, videoUrl, type NewVideo } from './data';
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
  // The stored video: its short link once Watch is pressed, Watch's own state, what is known of it
  // (its length once it has loaded, its size from Storage), and whether the preview takes focus.
  const [storedSrc, setStoredSrc] = useState<string | null>(null);
  const [watch, setWatch] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [storedFacts, setStoredFacts] = useState<{ seconds: number | null; bytes: number | null } | null>(
    null,
  );
  const [focusPreview, setFocusPreview] = useState(false);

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
    const room = space.data ? roomOf(space.data) : null;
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

  // Numbers and their units never part at a line's end ("100 MB").
  const size = (n: number) => formatBytes(n, lang).replace(/ /g, '\u00a0');
  // Said aloud as it starts, at each quarter and as it ends, not at every percent.
  const quarter = busy?.share != null ? Math.floor(busy.share * 4) * 25 : null;
  let status: string;
  if (busy)
    status =
      quarter === null
        ? t('coach.library.guide.videoReading')
        : t('coach.library.guide.videoEncoding', { percent: quarter });
  else if (video)
    status = t('coach.library.guide.videoNew', {
      details: `${clock(video.seconds)}, ${size(video.blob.size)}`,
    });
  else if (stored && storedFacts)
    status = t('coach.library.guide.videoKeptDetails', {
      details: [
        storedFacts.seconds !== null ? clock(storedFacts.seconds) : null,
        storedFacts.bytes !== null ? size(storedFacts.bytes) : null,
      ]
        .filter((x) => x !== null)
        .join(', '),
    });
  else status = t(stored ? 'coach.library.guide.videoKept' : 'coach.library.guide.videoNone');

  // The preview: the new clip from the device, or the stored one once Watch has signed it.
  const previewing = !busy && (video !== null || (stored !== null && storedSrc !== null));
  const replacing = video !== null && stored !== null && !busy;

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
        <div className="library-video-busy">
          <progress
            className="library-video-progress"
            max={1}
            value={busy.share ?? undefined}
            aria-label={t('coach.library.guide.progress')}
          />
          {busy.share !== null && (
            <span className="library-video-percent" aria-hidden="true">
              {Math.floor(busy.share * 100)}%
            </span>
          )}
        </div>
      )}
      {previewing && (
        <Preview
          key={video?.path ?? stored ?? ''}
          blob={video?.blob ?? null}
          src={video ? null : storedSrc}
          focus={focusPreview}
          onSeconds={(seconds) => {
            if (!video) setStoredFacts((f) => ({ seconds, bytes: f?.bytes ?? null }));
          }}
          onFailed={() => {
            // A stored file's link lasts ten minutes: after a failure Watch signs it afresh.
            setStoredSrc(null);
            setWatch('failed');
          }}
        />
      )}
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
          <>
            {replacing && (
              <Button
                variant="secondary"
                onClick={() => {
                  setProblem(null);
                  onKeep();
                }}
              >
                {t('coach.library.guide.keepVideo')}
              </Button>
            )}
            {stored && !video && storedSrc === null && (
              <Button
                variant="secondary"
                className="library-listen"
                loading={watch === 'loading'}
                onClick={() => {
                  if (watch === 'loading') return;
                  setFocusPreview(true);
                  setWatch('loading');
                  void Promise.all([videoUrl(stored), videoFacts(stored)]).then(([url, bytes]) => {
                    setStoredSrc(url);
                    setWatch(url ? 'idle' : 'failed');
                    if (bytes !== null) setStoredFacts((f) => ({ seconds: f?.seconds ?? null, bytes }));
                  });
                }}
              >
                <UiGlyph name="play" />
                {t('coach.library.guide.watchVideo')}
              </Button>
            )}
            <Button
              variant={replacing ? 'quiet' : 'secondary'}
              disabled={!coachId}
              onClick={() => {
                input.current?.click();
              }}
            >
              {t(has ? 'coach.library.guide.replaceVideo' : 'coach.library.guide.addVideo')}
            </Button>
            {has && (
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
          </>
        )}
      </div>
      <p className="field-error" role="alert">
        {problem
          ? t(`coach.library.guide.videoProblem.${problem}`)
          : watch === 'failed' && !busy
            ? t('coach.library.guide.watchFailed')
            : null}
      </p>
    </fieldset>
  );
}

/**
 * The demo video at about the size a phone shows it (as wide as the sheet, at most 480 wide and 70%
 * of the screen's height, the whole picture on night): the new clip from the device at once, or the
 * stored one by a short link once Watch is pressed (so opening the form downloads nothing). It takes
 * the focus of the Watch button it replaces.
 */
function Preview({
  blob,
  src,
  focus,
  onSeconds,
  onFailed,
}: {
  blob: Blob | null;
  src: string | null;
  focus: boolean;
  onSeconds: (seconds: number) => void;
  onFailed: () => void;
}) {
  const { t } = useTranslation();
  const el = useRef<HTMLVideoElement>(null);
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
  useEffect(() => {
    if (focus) el.current?.focus({ preventScroll: true });
  }, [focus]);
  return (
    // eslint-disable-next-line jsx-a11y/media-has-caption -- no captions yet (a follow-up, DECISIONS 2026-12-29): the coach's own clip, its steps in the instructions above
    <video
      ref={el}
      className="library-video-player"
      {...(blob ? {} : { src: src ?? undefined })}
      controls
      playsInline
      // The new clip is on the device already: read it whole; a stored one only its header.
      preload={blob ? 'auto' : 'metadata'}
      aria-label={t('coach.library.guide.video')}
      onLoadedMetadata={(e) => {
        const d = e.currentTarget.duration;
        if (Number.isFinite(d)) onSeconds(Math.round(d));
      }}
      onError={() => {
        if (!blob) onFailed();
      }}
    />
  );
}
