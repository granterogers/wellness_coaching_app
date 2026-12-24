import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { canPlay, downloadUrl, voiceNoteUrl, type VoiceUrl } from './voice';

/** One note at a time: starting one pauses the one playing. */
let playingNow: HTMLAudioElement | null = null;

const clock = (s: number) => {
  const whole = Math.max(0, Math.floor(s));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
};

/** What's said about the note under its controls, other than playing. */
type Note = 'none' | 'not-yet' | 'gone' | 'cant-play';

/**
 * Plays a client's voice note for the coach (brief §10). Play asks for a URL that lasts ten minutes
 * (a new one when too little of it is left to play the longest note, or when the file stops
 * loading part-way), then plays: Pause, the time so far, 1.5× speed, and a download when the
 * browser can't play the format: said at once when it says so (`canPlayType`), or when a try
 * fails. Nothing is fetched until Play or Download.
 */
export function VoicePlayer({
  noteId,
  durationSec,
  mimeType,
  time,
}: {
  noteId: number;
  durationSec: number;
  mimeType: string;
  /** When it was sent, as the feed shows it: tells one note's Play from another's. */
  time: string;
}) {
  const { t } = useTranslation();
  // Made on the first Play, never in the page: a voice note has no captions to offer, and the
  // buttons below drive it in the page's own type and language.
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<{ url: string; expiresAt: number } | null>(null);
  const mounted = useRef(true);
  // One fresh URL per Play when the file stops loading part-way, so a dead link can't loop.
  const retried = useRef(false);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [fast, setFast] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // A note's format never changes (and each player is keyed by its note), so asked once.
  const playable = useMemo(() => canPlay(mimeType), [mimeType]);
  const [note, setNote] = useState<Note>(playable ? 'none' : 'cant-play');
  const [failed, setFailed] = useState<'none' | 'play' | 'download'>('none');
  // Play, or a download instead, once the browser has said no (up front or on trying).
  const offerDownload = !playable || note === 'cant-play';

  useEffect(() => {
    mounted.current = true;
    return () => {
      // Leaving the page stops the sound and lets go of the file.
      mounted.current = false;
      const el = audio.current;
      if (!el) return;
      el.pause();
      el.removeAttribute('src');
      el.load();
      if (playingNow === el) playingNow = null;
    };
  }, []);

  /** A URL with enough life left, or what to say instead. */
  const fresh = async (why: 'play' | 'download' = 'play'): Promise<string | null> => {
    if (url.current && url.current.expiresAt > Date.now()) return url.current.url;
    setLoading(true);
    const got: VoiceUrl = await voiceNoteUrl(noteId);
    if (!mounted.current) return null;
    setLoading(false);
    if (got.kind === 'url') {
      url.current = { url: got.url, expiresAt: got.expiresAt };
      setLoaded(true);
      return got.url;
    }
    if (got.kind === 'not-yet') setNote('not-yet');
    else if (got.kind === 'gone') setNote('gone');
    else setFailed(why);
    return null;
  };

  const start = async (el: HTMLAudioElement) => {
    const src = await fresh();
    if (!src || !mounted.current) return;
    if (el.src !== src) {
      // A finished note starts again from the top; one paused part-way carries on.
      const resumeAt = el.ended ? 0 : el.currentTime;
      el.src = src;
      if (resumeAt > 0) el.currentTime = resumeAt;
    }
    el.playbackRate = fast ? 1.5 : 1;
    if (playingNow && playingNow !== el) playingNow.pause();
    playingNow = el;
    await el.play().catch((e: unknown) => {
      const name = e instanceof Error ? e.name : '';
      // Interrupted (another Play, a pause) or not allowed without a fresh tap: just stays paused.
      if (name === 'NotSupportedError' && mounted.current) setNote('cant-play');
    });
  };

  const element = () => {
    if (audio.current) return audio.current;
    const el = new Audio();
    el.preload = 'none';
    el.addEventListener('play', () => {
      setPlaying(true);
    });
    el.addEventListener('pause', () => {
      setPlaying(false);
    });
    el.addEventListener('ended', () => {
      setPlaying(false);
      setAt(0);
    });
    el.addEventListener('timeupdate', () => {
      setAt(el.currentTime);
    });
    el.addEventListener('error', () => {
      if (!el.getAttribute('src')) return;
      const code = el.error?.code;
      if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED || code === MediaError.MEDIA_ERR_DECODE) {
        setNote('cant-play');
      } else if (code === MediaError.MEDIA_ERR_NETWORK && !retried.current) {
        // Most likely the URL ran out part-way: a new one, from where it stopped.
        retried.current = true;
        url.current = null;
        el.removeAttribute('src');
        void start(el);
      }
    });
    audio.current = el;
    return el;
  };

  const download = async () => {
    setFailed('none');
    setNote('cant-play');
    // Always a new URL: one kept on the page may have run out.
    url.current = null;
    const src = await fresh('download');
    if (!src) return;
    const a = document.createElement('a');
    a.href = downloadUrl(src);
    a.download = '';
    a.click();
  };

  return (
    // Named by when it was sent, so one note's Play is told from another's.
    <span
      className="voice-player"
      role="group"
      aria-label={t('coach.client.voiceAbout', { time, length: clock(durationSec) })}
    >
      {playable && (
        <button
          type="button"
          className="btn btn-quiet voice-button"
          disabled={loading}
          onClick={() => {
            const el = element();
            if (playing) {
              el.pause();
              return;
            }
            // Called within the tap, so Safari lets it play once the URL arrives.
            if (!el.getAttribute('src')) el.load();
            retried.current = false;
            setNote('none');
            setFailed('none');
            void start(el);
          }}
        >
          {playing ? t('coach.client.pause') : t('coach.client.play')}
        </button>
      )}
      <span className="roster-data">
        {at > 0 || playing
          ? t('coach.client.playedOf', { at: clock(at), total: clock(durationSec) })
          : clock(durationSec)}
      </span>
      {loaded && (
        <button
          type="button"
          className="btn btn-quiet voice-button"
          aria-pressed={fast}
          onClick={() => {
            const next = !fast;
            setFast(next);
            if (audio.current) audio.current.playbackRate = next ? 1.5 : 1;
          }}
        >
          {t('coach.client.fast')}
        </button>
      )}
      {/* Always in the page, so what changes in it is announced. */}
      <span role="status" className="feed-error">
        {note === 'not-yet' && t('coach.client.notYet')}
        {note === 'gone' && t('coach.client.voiceGone')}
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
      {/* Inserted when it happens, which is when an alert is announced; each Play clears it. */}
      {failed !== 'none' && !loading && (
        <span role="alert" className="feed-error">
          {failed === 'play' ? t('coach.client.playFailed') : t('coach.client.downloadFailed')}
        </span>
      )}
    </span>
  );
}
