import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { player, stopPlayer, unlockPlayer } from '@/adapters/player';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { recordingUrl } from './data';

/** Hear the recording here: the new file from the device, or the stored one by a short link. */
export function Listen({ file, stored }: { file: File | null; stored: string | null }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'failed'>('idle');
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      stopPlayer();
      if (url.current?.startsWith('blob:')) URL.revokeObjectURL(url.current);
    },
    [],
  );
  // A stored file's link lasts ten minutes: after a failure it is signed afresh.
  const fail = () => {
    if (!file) url.current = null;
    setState('failed');
  };
  const play = async () => {
    unlockPlayer();
    const el = player();
    if (!el) return;
    if (!url.current) {
      setState('loading');
      url.current = file ? URL.createObjectURL(file) : stored ? await recordingUrl(stored) : null;
      if (!url.current) {
        fail();
        return;
      }
    }
    el.onended = () => {
      setState('idle');
    };
    el.onerror = fail;
    if (el.src !== url.current) el.src = url.current;
    await el.play().then(() => {
      setState('playing');
    }, fail);
  };
  return (
    <>
      <Button
        variant="secondary"
        className="library-listen"
        onClick={() => {
          if (state === 'loading') return;
          if (state === 'playing') {
            player()?.pause();
            setState('idle');
          } else void play();
        }}
      >
        <UiGlyph name={state === 'playing' ? 'pause' : 'play'} />
        {t(state === 'playing' ? 'coach.library.guide.stop' : 'coach.library.guide.listen')}
      </Button>
      {state === 'failed' && (
        <span className="field-error" role="alert">
          {t('coach.library.guide.listenFailed')}
        </span>
      )}
    </>
  );
}
