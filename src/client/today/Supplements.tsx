import { useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { SupplementRow } from '@/shared/supplements';
import { UiGlyph } from '@/ui/Glyph';
import { useJustLit } from '@/ui/useJustLit';
import { DOUBLE_TAP_MS } from '@/ui/PracticeCard';

/**
 * Today's supplements (DECISIONS 2026-12-23): a quiet list below the practices, never in the orbit.
 * A tap marks one taken, a second tap takes it back (both queued on this device, as practice ticks
 * are); the details show the coach's note. One gentle safety line under the list.
 */
export function Supplements({
  rows,
  closed,
  describedBy,
  note = null,
  onToggle,
  onDetails,
}: {
  rows: readonly SupplementRow[];
  /** Why nothing can be ticked, when the practice list above isn't there to say it. */
  note?: ReactNode;
  /** Logging is closed (consent withdrawn, or a refusal said so): shown, not tickable. */
  closed: boolean;
  describedBy?: string | undefined;
  onToggle: (row: SupplementRow) => void;
  onDetails: (row: SupplementRow) => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  if (rows.length === 0) return null;
  return (
    <section className="supplements" aria-labelledby={titleId}>
      <h2 id={titleId} className="supplements-title">
        <UiGlyph name="capsule" />
        {t('supplements.title')}
      </h2>
      <ul className="supplement-list">
        {rows.map((row) => (
          <li key={row.row.item_id} className="today-item supplement-item" data-supplement={row.row.item_id}>
            <SupplementButton
              row={row}
              closed={closed}
              describedBy={describedBy}
              onToggle={() => {
                onToggle(row);
              }}
            />
            <button
              type="button"
              className="today-more"
              aria-label={t('supplements.more', { title: row.title })}
              onClick={() => {
                onDetails(row);
              }}
            >
              <UiGlyph name="more" />
            </button>
          </li>
        ))}
      </ul>
      {note}
      <p className="supplements-safety">{t('supplements.safety')}</p>
    </section>
  );
}

function SupplementButton({
  row,
  closed,
  describedBy,
  onToggle,
}: {
  row: SupplementRow;
  closed: boolean;
  describedBy: string | undefined;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const queuedId = useId();
  const justLit = useJustLit(row.taken) || undefined;
  // A double tap takes it once, as on a practice card (brief §19.5).
  const tookAt = useRef(Number.NEGATIVE_INFINITY);
  const detail = `${row.amount} · ${t(`supplements.when.${row.row.time_of_day}`)}`;
  return (
    <button
      type="button"
      className="supplement"
      aria-pressed={row.taken}
      aria-disabled={closed || undefined}
      aria-describedby={[row.queued ? queuedId : null, describedBy].filter(Boolean).join(' ') || undefined}
      onClick={() => {
        if (closed) return;
        const now = Date.now();
        const since = now - tookAt.current;
        if (since >= 0 && since < DOUBLE_TAP_MS) return;
        tookAt.current = row.taken ? Number.NEGATIVE_INFINITY : now;
        onToggle();
      }}
    >
      <span className="supplement-text">
        <span className="supplement-name">{row.title}</span>
        <span className="supplement-detail">
          {detail}
          {row.queued ? (
            <span aria-hidden="true">
              {' · '}
              <span id={queuedId}>{t('ui.queued')}</span>
            </span>
          ) : null}
        </span>
      </span>
      <span className="supplement-check" data-taken={row.taken} data-just-lit={justLit} aria-hidden="true" />
    </button>
  );
}
