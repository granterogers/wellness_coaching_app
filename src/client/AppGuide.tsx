import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Brand } from '@/ui/Brand';

/**
 * The client guide film, served from the app's own Pages site (public/films; DECISIONS 2026-12-30),
 * never precached: the service worker lists no .mp4 or .jpg (vite.config.ts), and leaves /films/ to
 * the network.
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
  const title = t('appGuide.title');
  useEffect(() => {
    const before = document.title;
    document.title = `${title} · Grant Rogers Wellness`;
    return () => {
      document.title = before;
    };
  }, [title]);
  return (
    <main className="screen film">
      <Brand />
      <div className="film-words">
        <h1 className="font-display text-title">{title}</h1>
        <p>{t('appGuide.intro')}</p>
        {/* The film is in English: a Spanish reader is told so before pressing play. */}
        {i18n.language.startsWith('es') && <p>{t('appGuide.inEnglish')}</p>}
      </div>
      <video
        className="film-video"
        src={GUIDE_FILM}
        poster={GUIDE_POSTER}
        controls
        playsInline
        preload="metadata"
        aria-label={title}
        onError={() => {
          setFailed(true);
        }}
      >
        <track kind="captions" src={GUIDE_CAPTIONS} srcLang="en" label={t('appGuide.captions')} />
      </video>
      <p className="film-note" role="status">
        {failed ? t('appGuide.failed') : t('appGuide.voice')}
      </p>
      <Link to="/" className="btn btn-secondary film-open">
        {t('appGuide.open')}
      </Link>
    </main>
  );
}
