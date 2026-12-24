import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Drawer } from 'vaul';
import type { TodayCard } from '@/shared/today';
import { Button } from '@/ui/Button';
import { webHaptics } from '@/adapters/haptics';

/**
 * A practice's details (brief §8: instructions and media) and the ways to log it that a tap
 * doesn't give: partly done, done, or not done yet. While logging is closed, `closedNote` says
 * why in their place.
 */
export function PracticeSheet({
  card,
  onClose,
  onDone,
  onPartly,
  onNotDone,
  closedNote = null,
}: {
  card: TodayCard | null;
  closedNote?: ReactNode;
  onClose: () => void;
  onDone: () => void;
  onPartly: () => void;
  onNotDone: () => void;
}) {
  const { t } = useTranslation();
  // Keep showing the last practice while the sheet slides away.
  const [shown, setShown] = useState(card);
  if (card && card !== shown) setShown(card);
  return (
    <Drawer.Root
      open={card !== null}
      // Let go of a drag that closes the sheet: a small tick, as the sheet goes.
      onRelease={(_event, stillOpen) => {
        if (!stillOpen) webHaptics.snap();
      }}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="sheet-overlay" />
        <Drawer.Content className="sheet" aria-describedby={undefined}>
          <div className="sheet-handle" aria-hidden="true" />
          {shown && (
            <>
              <Drawer.Title className="font-display text-prompt">{shown.title}</Drawer.Title>
              {shown.instructions && (
                <section className="sheet-section" aria-label={t('today.howTo')}>
                  <p className="sheet-body">{shown.instructions}</p>
                </section>
              )}
              {shown.item.media_url?.startsWith('https://') && (
                <a
                  className="btn btn-quiet"
                  href={shown.item.media_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>{t('today.media')}</span>
                </a>
              )}
              {closedNote}
              <div className="sheet-actions">
                {!closedNote && shown.status !== 'done' && (
                  <Button onClick={onDone}>{t('today.markDone')}</Button>
                )}
                {!closedNote && shown.status === null && (
                  <Button variant="secondary" onClick={onPartly}>
                    {t('today.markPartly')}
                  </Button>
                )}
                {!closedNote && shown.status !== null && (
                  <Button variant="secondary" onClick={onNotDone}>
                    {t('today.markNotDone')}
                  </Button>
                )}
                <Button variant="quiet" onClick={onClose}>
                  {t('today.close')}
                </Button>
              </div>
            </>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
