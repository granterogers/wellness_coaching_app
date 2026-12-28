import { useEffect, useId, useRef } from 'react';
import { PRACTICE_TINT, type PracticeType } from '@/shared/practice';
import { PracticeGlyph, UiGlyph } from './Glyph';
import { useJustLit } from './useJustLit';

/**
 * One practice on Today (option B, the coach's choice 2026-12-26): tapping the card opens the
 * practice (its guide, timer, recording and why it helps), and the round tick beside it logs it
 * without opening. A guided practice also shows Start, which opens it with its timer or recording
 * running. The tint names the type; the lit point shows completion; text is always ink.
 *
 * The tick carries the done state in `aria-pressed` under a name that never changes ("Done: Yoga"),
 * and the queued note is the card's description, so nothing is renamed when it is ticked, online or
 * offline. A long press on the tick (LONG_PRESS_MS) calls `onLongPress` instead (brief §8: "Partial"
 * by long-press); the same choice is in the practice's sheet, so nothing depends on the gesture. A
 * tap within DOUBLE_TAP_MS of a tap that ticked is ignored: a double tap ticks once (brief §19.5)
 * rather than ticking and taking it back. A quick tap after taking a tick back still puts it back.
 */
export const LONG_PRESS_MS = 500;
export const DOUBLE_TAP_MS = 400;

export interface StartAction {
  /** The visible word ("Start"). */
  label: string;
  /** Its accessible name, with the practice ("Start Box breathing"). */
  name: string;
  onStart: () => void;
}

/** When a practice suits best (DECISIONS 2026-12-26): a sun or a moon, always with its word. */
export interface DaypartLabel {
  kind: 'day' | 'night';
  /** "Daytime" or "Night-time". */
  label: string;
}

export function PracticeCard({
  type,
  title,
  detail,
  done,
  partial = false,
  tickLabel,
  queued = false,
  queuedLabel,
  disabled,
  unavailable = false,
  describedBy,
  force,
  next = false,
  start,
  daypart,
  onOpen,
  onToggle,
  onLongPress,
}: {
  type: PracticeType;
  title: string;
  detail: string;
  /** Ticked: done, or partly done. */
  done: boolean;
  /** Only partly done: its point is half lit, as on the orbit (the detail line says so in words). */
  partial?: boolean;
  /** The tick's accessible name ("Done: Yoga"). */
  tickLabel: string;
  queued?: boolean;
  queuedLabel?: string;
  disabled?: boolean;
  /**
   * Can't be logged now (logging closed): the tick shows disabled but stays focusable, with the
   * reason as its description (`describedBy`), so focus and the tab order stay. The caller ignores
   * taps. The practice still opens.
   */
  unavailable?: boolean;
  describedBy?: string | undefined;
  force?: 'hover' | 'pressed' | 'focus';
  /** The next practice to do: edged in the accent, so the eye finds it (still, never looping). */
  next?: boolean;
  start?: StartAction | undefined;
  daypart?: DaypartLabel | undefined;
  onOpen?: () => void;
  onToggle?: () => void;
  onLongPress?: () => void;
}) {
  const queuedId = useId();
  // A fresh tick blooms, and so does a partly done practice raised to done.
  const ticked = useJustLit(done);
  const raised = useJustLit(done && !partial);
  const justLit = ticked || raised || undefined;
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
  const description = [showQueued ? queuedId : null, describedBy].filter(Boolean).join(' ') || undefined;
  return (
    <div
      className="practice"
      style={{ background: `var(--tint-${PRACTICE_TINT[type]})` }}
      data-done={done}
      data-force={force}
      data-next={next || undefined}
      data-start={start ? true : undefined}
      data-daypart={daypart?.kind}
    >
      <button
        type="button"
        className="practice-open"
        aria-haspopup="dialog"
        aria-describedby={showQueued ? queuedId : undefined}
        disabled={disabled}
        onClick={onOpen}
      >
        <PracticeGlyph type={type} />
        <span className="practice-text">
          {/* The comma is read, not shown: the grid lays title and detail on lines of their own, and a
              screen reader would otherwise run them together ("Yoga20 minutes"). */}
          <span className="practice-title">{title}</span>
          <span className="sr-only">,</span>{' '}
          <span className="practice-detail">
            {daypart && (
              <>
                <span className="practice-daypart" data-daypart={daypart.kind}>
                  <UiGlyph name={daypart.kind === 'day' ? 'sun' : 'moon'} />
                  {daypart.label}
                </span>
                {detail ? ' · ' : null}
              </>
            )}
            {detail}
            {showQueued ? (
              <span className="practice-queued" aria-hidden="true">
                {' · '}
                <span id={queuedId}>{queuedLabel}</span>
              </span>
            ) : null}
          </span>
        </span>
      </button>
      {start && (
        <button
          type="button"
          className="practice-start"
          aria-label={start.name}
          disabled={disabled}
          onClick={start.onStart}
        >
          <UiGlyph name="play" />
          {start.label}
        </button>
      )}
      <button
        type="button"
        className="practice-tick"
        aria-label={tickLabel}
        aria-pressed={done}
        aria-describedby={description}
        aria-disabled={unavailable || undefined}
        disabled={disabled}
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
        <span
          className="practice-point"
          data-done={done && partial ? 'partial' : done}
          data-just-lit={justLit}
          aria-hidden="true"
        >
          <svg className="practice-check" viewBox="0 0 24 24" focusable="false">
            <path d="M6.5 12.5l3.75 3.75L17.5 8.5" />
          </svg>
        </span>
      </button>
    </div>
  );
}
