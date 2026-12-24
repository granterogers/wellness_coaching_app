import { useCallback } from 'react';

/**
 * A short message at the foot of the screen with an optional action (the 5 s undo, brief §8).
 * The caller owns the timer, and hears through `onHold` while a pointer rests on the message or
 * focus is inside it, so the offer never vanishes under someone reaching for it. A polite live
 * region, so it is announced without moving focus.
 */
export function Snackbar({
  message,
  actionLabel,
  onAction,
  onHold,
}: {
  message: string | null;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  onHold?: ((held: boolean) => void) | undefined;
}) {
  // Listens to what bubbles up from the message and its action; the message itself isn't a control.
  const watch = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !onHold) return;
      const hold = () => {
        onHold(true);
      };
      const release = () => {
        onHold(false);
      };
      const events = [
        ['pointerenter', hold],
        ['pointerleave', release],
        ['focusin', hold],
        ['focusout', release],
      ] as const;
      for (const [name, fn] of events) el.addEventListener(name, fn);
      return () => {
        for (const [name, fn] of events) el.removeEventListener(name, fn);
        onHold(false); // gone from under the pointer or focus
      };
    },
    [onHold],
  );
  return (
    <div className="snackbar-slot" role="status">
      {message && (
        <div className="snackbar" ref={watch}>
          <span>{message}</span>
          {actionLabel && onAction && (
            <button type="button" className="snackbar-action" onClick={onAction}>
              {actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
