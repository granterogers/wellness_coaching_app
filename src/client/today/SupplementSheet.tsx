import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Drawer } from 'vaul';
import { webHaptics } from '@/adapters/haptics';
import type { SupplementRow } from '@/shared/supplements';
import { Button } from '@/ui/Button';

/**
 * A supplement's details: how much and when, the coach's note, the safety line, and taken / not
 * taken yet. While logging is closed, `closedNote` says why in place of the buttons.
 */
export function SupplementSheet({
  row,
  onClose,
  onTaken,
  onNotTaken,
  closedNote = null,
}: {
  row: SupplementRow | null;
  closedNote?: ReactNode;
  onClose: () => void;
  onTaken: () => void;
  onNotTaken: () => void;
}) {
  const { t } = useTranslation();
  // Keep showing the last supplement while the sheet slides away.
  const [shown, setShown] = useState(row);
  if (row && row !== shown) setShown(row);
  return (
    <Drawer.Root
      // Focus moves into the sheet as it opens, so its focus trap holds (vaul leaves it outside).
      // eslint-disable-next-line jsx-a11y/no-autofocus -- a modal dialog takes the focus (WAI-ARIA dialog pattern)
      autoFocus
      open={row !== null}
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
              <p className="sheet-body">
                {shown.amount} · {t(`supplements.when.${shown.row.time_of_day}`)}
              </p>
              {shown.note && (
                <section className="sheet-section" aria-label={t('supplements.note')}>
                  <p className="field-hint">{t('supplements.note')}</p>
                  <p className="sheet-body">{shown.note}</p>
                </section>
              )}
              <p className="supplements-safety">{t('supplements.safety')}</p>
              {closedNote}
              <div className="sheet-actions">
                {!closedNote && !shown.taken && (
                  <Button onClick={onTaken}>{t('supplements.markTaken')}</Button>
                )}
                {!closedNote && shown.taken && (
                  <Button variant="secondary" onClick={onNotTaken}>
                    {t('supplements.markNotTaken')}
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
