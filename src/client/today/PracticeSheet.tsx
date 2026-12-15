import { useTranslation } from 'react-i18next';
import { Drawer } from 'vaul';
import type { TodayCard } from '@/shared/today';
import { Button } from '@/ui/Button';

/**
 * A practice's details (brief §8: instructions and media) and the ways to log it that a tap
 * doesn't give: partly done, done, or not done yet.
 */
export function PracticeSheet({
  card,
  onClose,
  onDone,
  onPartly,
  onNotDone,
}: {
  card: TodayCard | null;
  onClose: () => void;
  onDone: () => void;
  onPartly: () => void;
  onNotDone: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Drawer.Root
      open={card !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="sheet-overlay" />
        <Drawer.Content className="sheet" aria-describedby={undefined}>
          <div className="sheet-handle" aria-hidden="true" />
          {card && (
            <>
              <Drawer.Title className="font-display text-prompt">{card.title}</Drawer.Title>
              {card.instructions && (
                <section className="sheet-section" aria-label={t('today.howTo')}>
                  <p className="sheet-body">{card.instructions}</p>
                </section>
              )}
              {card.item.media_url?.startsWith('https://') && (
                <a
                  className="btn btn-quiet"
                  href={card.item.media_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>{t('today.media')}</span>
                </a>
              )}
              <div className="sheet-actions">
                {card.status !== 'done' && <Button onClick={onDone}>{t('today.markDone')}</Button>}
                {card.status === null && (
                  <Button variant="secondary" onClick={onPartly}>
                    {t('today.markPartly')}
                  </Button>
                )}
                {card.status !== null && (
                  <Button variant="secondary" onClick={onNotDone}>
                    {t('today.markNotDone')}
                  </Button>
                )}
              </div>
            </>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
