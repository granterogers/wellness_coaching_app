import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';
import { Brand } from '@/ui/Brand';
import { Button } from '@/ui/Button';
import { useOffline } from './useOffline';

/**
 * The client guide film, served from the app's own Pages site (public/films; DECISIONS 2026-12-30),
 * never kept by the service worker: its precache lists none of films/**, its image cache leaves
 * them out, and its navigation fallback leaves /films/ to the network.
 */
export const GUIDE_FILM = '/films/client-guide-en.mp4';
export const GUIDE_POSTER = '/films/client-guide-en.jpg';
/** Its words as captions, off until chosen: the film carries them on screen already. */
export const GUIDE_CAPTIONS = '/films/client-guide-en.vtt';

/**
 * /guide: how the app works, as a short film. Public (the invite email links here before the
 * client has signed in) and its own chunk, so the app's first load carries only its route.
 */
export function AppGuide() {
  const { t, i18n } = useTranslation();
  const [failed, setFailed] = useState(false);
  const offline = useOffline();
  const video = useRef<HTMLVideoElement>(null);
  // Arrived from a screen of the app (Me's Help): Back returns there. From the email: the app.
  const fromApp = useLocation().key !== 'default';
  const navigate = useNavigate();
  // WebKit can fail a load (a 404, no connection) before React has listened for its error event:
  // what the element already holds is read once it is on the page, and later errors by the event.
  useEffect(() => {
    if (video.current?.error) setFailed(true);
  }, []);
  const title = t('appGuide.title');
  useEffect(() => {
    const before = document.title;
    document.title = `${title} · Grant Rogers Wellness`;
    return () => {
      document.title = before;
    };
  }, [title]);
  const retry = () => {
    // Shown again at once, so the film can take the focus from the button that goes.
    flushSync(() => {
      setFailed(false);
    });
    const el = video.current;
    if (!el) return;
    el.load();
    // The button goes with the panel: focus stays in the same place, on the film.
    el.focus();
  };
  return (
    <main className="screen film">
      <Brand />
      <div className="film-words">
        <h1 className="font-display text-title">{title}</h1>
        <p>{t('appGuide.intro')}</p>
        {/* The film is in English: a Spanish reader is told so before pressing play. */}
        {i18n.language.startsWith('es') && <p>{t('appGuide.inEnglish')}</p>}
        <p className="film-note">{t('appGuide.voice')}</p>
      </div>
      <div className="film-stage">
        <video
          ref={video}
          className="film-video"
          src={GUIDE_FILM}
          poster={GUIDE_POSTER}
          controls
          playsInline
          preload="metadata"
          aria-label={title}
          hidden={failed}
          onError={() => {
            setFailed(true);
          }}
        >
          <track kind="captions" src={GUIDE_CAPTIONS} srcLang="en" label={t('appGuide.captions')} />
        </video>
        {/* In the film's place while it can't load: what happened, and a way to try again. */}
        <div className="film-failed" hidden={!failed}>
          <p role="status">{failed ? t(offline ? 'appGuide.offline' : 'appGuide.failed') : ''}</p>
          {failed && (
            <Button variant="secondary" onClick={retry}>
              {t('guide.tryAgain')}
            </Button>
          )}
        </div>
      </div>
      {fromApp ? (
        <Button
          variant="secondary"
          onClick={() => {
            void navigate(-1);
          }}
        >
          {t('appGuide.back')}
        </Button>
      ) : (
        <Link to="/" className="btn btn-secondary">
          {t('appGuide.open')}
        </Link>
      )}
    </main>
  );
}
