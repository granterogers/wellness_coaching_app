import { PRACTICE_TINT, type PracticeType } from '@/shared/practice';
import { PracticeGlyph } from './Glyph';

/**
 * One practice on Today. Tapping the card marks it done (logging is the last breath of the
 * practice). The tint names the type; the lit point shows completion; text is always ink.
 * `aria-pressed` carries the done state, so the accessible name never changes when it is ticked.
 */
export function PracticeCard({
  type,
  title,
  detail,
  done,
  queued = false,
  queuedLabel,
  disabled,
  force,
  onToggle,
}: {
  type: PracticeType;
  title: string;
  detail: string;
  done: boolean;
  queued?: boolean;
  queuedLabel?: string;
  disabled?: boolean;
  force?: 'hover' | 'pressed' | 'focus';
  onToggle?: () => void;
}) {
  return (
    <button
      type="button"
      className="practice"
      style={{ background: `var(--tint-${PRACTICE_TINT[type]})` }}
      aria-pressed={done}
      disabled={disabled}
      data-force={force}
      onClick={onToggle}
    >
      <PracticeGlyph type={type} />
      <span className="practice-text">
        <span className="practice-title">{title}</span>
        <span className="practice-detail">
          {detail}
          {queued && queuedLabel ? <span className="practice-queued"> · {queuedLabel}</span> : null}
        </span>
      </span>
      <span className="practice-point" data-done={done} aria-hidden="true" />
    </button>
  );
}
