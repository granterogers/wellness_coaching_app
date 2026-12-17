import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { voiceNoteUrl, downloadUrl } from './voice';

/** One note at a time: starting one pauses the one playing. */
let playingNow: HTMLAudioElement | null = null;

const clock = (s: number) => {
  const whole = Math.max(0, Math.floor(s));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
};

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; url: string; expiresAt: number }
  | { kind: 'not-yet' }
  | { kind: 'failed' };

/**
 * Plays a client's voice note for the coach (brief §10): Play asks for a URL that lasts ten
 * minutes (a new one when it's run out), then plays; Pause, the time so far, 1.5× speed, and a
 * download for a browser that can't play the format. Nothing is fetched until Play.
 */
export function VoicePlayer({ noteId, durationSec }: { noteId: number; durationSec: number }) {
  const { t } = useTranslation();
  // Made on the first Play, never in the page: a voice note has no captions to offer, and the
  // buttons below drive it in the page's own type and language.
  const audio = useRef<HTMLAudioElement | null>(null);
  const readyRef = useRef(false);
  const timeId = useId();
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [fast, setFast] = useState(false);
  const [unplayable, setUnplayable] = useState(false);

  useEffect(() => {
    return () => {
      // Leaving the page stops the sound and lets go of the file.
      audio.current?.pause();
      audio.current?.removeAttribute('src');
    };
  }, []);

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
      // A URL that expired mid-way, or a format this browser can't play.
      if (readyRef.current) setUnplayable(true);
    });
    audio.current = el;
    return el;
  };

  const play = async () => {
    const el = element();
    let url = state.kind === 'ready' && state.expiresAt > Date.now() ? state.url : null;
    if (!url) {
      setState({ kind: 'loading' });
      const got = await voiceNoteUrl(noteId);
      if (got.kind !== 'url') {
        setState(got);
        return;
      }
      setState({ kind: 'ready', url: got.url, expiresAt: got.expiresAt });
      readyRef.current = true;
      url = got.url;
      const resumeAt = el.currentTime;
      el.src = url;
      if (resumeAt > 0) el.currentTime = resumeAt;
    }
    el.playbackRate = fast ? 1.5 : 1;
    setUnplayable(false);
    if (playingNow && playingNow !== el) playingNow.pause();
    playingNow = el;
    await el.play().catch(() => {
      setUnplayable(true);
    });
  };

  const total = durationSec;
  const busy = state.kind === 'loading';
  return (
    <span className="voice-player">
      <button
        type="button"
        className="btn btn-quiet voice-button"
        aria-describedby={timeId}
        disabled={busy}
        onClick={() => {
          if (playing) audio.current?.pause();
          else void play();
        }}
      >
        {playing ? t('coach.client.pause') : t('coach.client.play')}
      </button>
      <span id={timeId} className="roster-data">
        {at > 0 || playing
          ? t('coach.client.playedOf', { at: clock(at), total: clock(total) })
          : clock(total)}
      </span>
      {state.kind === 'ready' && (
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
      {state.kind === 'ready' && unplayable && (
        <span className="feed-error">
          {t('coach.client.cantPlay')}{' '}
          <a href={downloadUrl(state.url)} download>
            {t('coach.client.download')}
          </a>
        </span>
      )}
      <span role="status" className="feed-error">
        {state.kind === 'not-yet' && t('coach.client.notYet')}
      </span>
      {/* Inserted when it happens, which is when an alert is announced. */}
      {state.kind === 'failed' && (
        <span role="alert" className="feed-error">
          {t('coach.client.playFailed')}
        </span>
      )}
    </span>
  );
}
