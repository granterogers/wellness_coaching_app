/**
 * A short message at the foot of the screen with an optional action (the 5 s undo, brief §8).
 * The caller owns the timer. A polite live region, so it is announced without moving focus.
 */
export function Snackbar({
  message,
  actionLabel,
  onAction,
}: {
  message: string | null;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
}) {
  return (
    <div className="snackbar-slot" role="status">
      {message && (
        <div className="snackbar">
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
