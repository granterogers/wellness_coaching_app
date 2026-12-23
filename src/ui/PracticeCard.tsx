import { useEffect, useId, useRef } from 'react';
import { PRACTICE_TINT, type PracticeType } from '@/shared/practice';
import { PracticeGlyph } from './Glyph';
import { useJustLit } from './useJustLit';

/**
 * One practice on Today. Tapping the card marks it done (logging is the last breath of the
 * practice). The tint names the type; the lit point shows completion; text is always ink.
 * `aria-pressed` carries the done state and the queued note is the description, so the accessible
 * name never changes when it is ticked, online or offline. A long press (LONG_PRESS_MS) calls
 * `onLongPress` instead (brief §8: "Partial" by long-press); the same choice is also offered in
 * the practice's details, so nothing depends on the gesture. A tap within DOUBLE_TAP_MS of a tap that
 * ticked the practice is ignored: a double tap ticks once (brief §19.5) rather than ticking and
 * taking it back. A quick tap after taking a tick back still puts it back.
 */
export const LONG_PRESS_MS = 500;
export const DOUBLE_TAP_MS = 400;

export function PracticeCard({
  type,
  title,
  detail,
  done,
  queued = false,
  queuedLabel,
  disabled,
  unavailable = false,
  describedBy,
  force,
  next = false,
  onToggle,
  onLongPress,
}: {
  type: PracticeType;
  title: string;
  detail: string;
  done: boolean;
  queued?: boolean;
  queuedLabel?: string;
  disabled?: boolean;
  /**
   * Can't be logged now (logging closed): shown as disabled but kept focusable, with the reason
   * as its description (`describedBy`), so focus and the tab order stay. The caller ignores taps.
   */
  unavailable?: boolean;
  describedBy?: string | undefined;
  force?: 'hover' | 'pressed' | 'focus';
  /** The next practice to do: edged in the accent, so the eye finds it (still, never looping). */
  next?: boolean;
  onToggle?: () => void;
  onLongPress?: () => void;
}) {
  const queuedId = useId();
  const justLit = useJustLit(done) || undefined;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressed = useRef(false);
  const tickedAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  const press = onLongPress
    ? {
        onPointerDown: () => {
          pressed.current = false;
          cancel();
          timer.current = setTimeout(() => {
            timer.current = null;
            pressed.current = true;
            onLongPress();
          }, LONG_PRESS_MS);
        },
        onPointerUp: cancel,
        onPointerLeave: cancel,
        onPointerCancel: cancel,
        onContextMenu: (e: { preventDefault: () => void }) => {
          e.preventDefault(); // no text menu on a long press
        },
      }
    : {};
  const showQueued = queued && Boolean(queuedLabel);
  return (
    <button
      type="button"
      className="practice"
      style={{ background: `var(--tint-${PRACTICE_TINT[type]})` }}
      aria-pressed={done}
      aria-describedby={[showQueued ? queuedId : null, describedBy].filter(Boolean).join(' ') || undefined}
      aria-disabled={unavailable || undefined}
      disabled={disabled}
      data-force={force}
      data-next={next || undefined}
      {...press}
      onClick={() => {
        // The click that ends a long press was the long press.
        if (pressed.current) {
          pressed.current = false;
          return;
        }
        const now = Date.now();
        const since = now - tickedAt.current;
        if (since >= 0 && since < DOUBLE_TAP_MS) return; // a clock set back never locks the card
        tickedAt.current = done ? Number.NEGATIVE_INFINITY : now;
        onToggle?.();
      }}
    >
      <PracticeGlyph type={type} />
      <span className="practice-text">
        <span className="practice-title">{title}</span>
        <span className="practice-detail">
          {detail}
          {showQueued ? (
            <span className="practice-queued" aria-hidden="true">
              {' · '}
              <span id={queuedId}>{queuedLabel}</span>
            </span>
          ) : null}
        </span>
      </span>
      <span className="practice-point" data-done={done} data-just-lit={justLit} aria-hidden="true" />
    </button>
  );
}
