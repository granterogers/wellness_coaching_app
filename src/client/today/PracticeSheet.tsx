import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Drawer } from 'vaul';
import { sheetFocus } from './sheetFocus';
import type { TodayCard } from '@/shared/today';
import type { Guide } from '@/shared/guide';
import { Button } from '@/ui/Button';
import { webHaptics } from '@/adapters/haptics';
import { Benefits, GuideTop } from './Guide';
import { WatchHow } from './WatchHow';

/**
 * A practice, opened from its card (option B, DECISIONS 2026-12-26): its drawing, its recording or
 * timer (already running when it was opened with Start), the coach's demo video (DECISIONS
 * 2026-12-29, fetched only when asked for), how to do it, why it helps and the
 * research, and the ways to log it: done, partly done, or not done yet. While logging is closed,
 * `closedNote` says why in their place.
 */
export function PracticeSheet({
  card,
  returnFocus,
  onClose,
  onDone,
  onPartly,
  onNotDone,
  closedNote = null,
  guide,
  autostart = false,
}: {
  /** What gets the focus back once the sheet has closed: what opened it. */
  returnFocus: () => HTMLElement | null;
  card: TodayCard | null;
  /** The practice's guide, if it has one. */
  guide?: Guide | undefined;
  /** Opened with Start: the recording or timer begins at once. */
  autostart?: boolean;
  closedNote?: ReactNode;
  onClose: () => void;
  onDone: () => void;
  onPartly: () => void;
  onNotDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  // Keep showing the last practice (and its guide) while the sheet slides away.
  const [shown, setShown] = useState(card);
  const [shownGuide, setShownGuide] = useState(guide);
  if (card && card !== shown) setShown(card);
  if (card && guide !== shownGuide) setShownGuide(guide);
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
        <Drawer.Content className="sheet" {...sheetFocus(returnFocus)} aria-describedby={undefined}>
          <div className="sheet-handle" aria-hidden="true" />
          {shown && (
            <>
              <Drawer.Title className="font-display text-prompt">{shown.title}</Drawer.Title>
              {shownGuide && card && (
                // Keyed by the practice and how it was opened, so a timer never carries over.
                <GuideTop
                  key={`${shown.item.item_id}:${String(autostart)}`}
                  guide={shownGuide}
                  practiceId={shown.item.practice_id}
                  minutes={shown.item.duration_min}
                  title={shown.title}
                  autostart={autostart}
                />
              )}
              {shownGuide?.video_path && card && (
                <WatchHow
                  key={`${shown.item.practice_id}:${shownGuide.video_path}`}
                  practiceId={shown.item.practice_id}
                  videoPath={shownGuide.video_path}
                  title={shown.title}
                />
              )}
              {shown.instructions && (
                <section className="sheet-section" aria-label={t('today.howTo')}>
                  <p className="sheet-body">{shown.instructions}</p>
                </section>
              )}
              {shownGuide && <Benefits guide={shownGuide} language={i18n.language} />}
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
