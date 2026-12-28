import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { canPlay, downloadUrl, voiceNoteUrl } from './voice';

const clock = (s: number) => {
  const whole = Math.max(0, Math.floor(s));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
};

type Note = 'none' | 'not-yet' | 'gone' | 'cant-play';

/**
 * Plays a client's video note for the coach (DECISIONS 2026-12-28). Nothing is fetched until
 * Watch: then a URL that lasts ten minutes (from `voice-note-url`, signed in video-notes) and the
 * browser's own video controls, inline, at most 30 seconds. A download when the browser can't play
 * the format, said at once (`canPlayType`) or when a try fails. Hide takes the video away again
 * and lets go of the file.
 */
export function VideoPlayer({
  noteId,
  durationSec,
  mimeType,
  time,
}: {
  noteId: number;
  durationSec: number;
  mimeType: string;
  time: string;
}) {
  const { t } = useTranslation();
  const mounted = useRef(true);
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const playable = useMemo(() => canPlay(mimeType), [mimeType]);
  const [note, setNote] = useState<Note>(playable ? 'none' : 'cant-play');
  const [failed, setFailed] = useState<'none' | 'play' | 'download'>('none');
  const offerDownload = !playable || note === 'cant-play';

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Once the URL is in, the video starts (the coach asked for it with Watch).
  useEffect(() => {
    if (src) void video.current?.play().catch(() => undefined);
  }, [src]);

  const ask = async (why: 'play' | 'download'): Promise<string | null> => {
    setLoading(true);
    setFailed('none');
    const got = await voiceNoteUrl(noteId);
    if (!mounted.current) return null;
    setLoading(false);
    if (got.kind === 'url') return got.url;
    if (got.kind === 'not-yet') setNote('not-yet');
    else if (got.kind === 'gone') setNote('gone');
    else setFailed(why);
    return null;
  };

  const watch = async () => {
    setNote('none');
    const url = await ask('play');
    if (url) setSrc(url);
  };

  const download = async () => {
    setNote('cant-play');
    const url = await ask('download');
    if (!url) return;
    const a = document.createElement('a');
    a.href = downloadUrl(url);
    a.download = '';
    a.click();
  };

  // The picture goes on its own row under the note's line (`.video-watch`), not inside it.
  return (
    <>
      <span
        className="voice-player video-player"
        role="group"
        aria-label={t('coach.client.videoAbout', { time, length: clock(durationSec) })}
      >
        {playable &&
          (src ? (
            <button
              type="button"
              className="btn btn-quiet voice-button"
              onClick={() => {
                setSrc(null);
              }}
            >
              {t('coach.client.hideVideo')}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-quiet voice-button"
              disabled={loading}
              onClick={() => void watch()}
            >
              {t('coach.client.watch')}
            </button>
          ))}
        <span className="roster-data">{clock(durationSec)}</span>
        <span role="status" className="feed-error">
          {note === 'not-yet' && t('coach.client.notYet')}
          {note === 'gone' && t('coach.client.videoGone')}
          {note === 'cant-play' && t('coach.client.cantPlay')}
        </span>
        {offerDownload && (
          <button
            type="button"
            className="btn btn-quiet voice-button"
            disabled={loading}
            onClick={() => void download()}
          >
            {t('coach.client.download')}
          </button>
        )}
        {failed !== 'none' && !loading && (
          <span role="alert" className="feed-error">
            {failed === 'play' ? t('coach.client.playFailed') : t('coach.client.downloadFailed')}
          </span>
        )}
      </span>
      {src && note !== 'cant-play' && (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- a client's own short recording: there are no captions to give
        <video
          ref={video}
          className="video-watch"
          src={src}
          controls
          playsInline
          preload="metadata"
          aria-label={t('coach.client.videoAbout', { time, length: clock(durationSec) })}
          onError={() => {
            const code = video.current?.error?.code;
            if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED || code === MediaError.MEDIA_ERR_DECODE) {
              setNote('cant-play');
              setSrc(null);
            } else if (code === MediaError.MEDIA_ERR_NETWORK) {
              setSrc(null);
              setFailed('play');
            }
          }}
        />
      )}
    </>
  );
}
