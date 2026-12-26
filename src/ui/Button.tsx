import type { ComponentPropsWithRef } from 'react';

type Variant = 'primary' | 'secondary' | 'quiet';

/** Primary is the one accent action on a screen; secondary is outlined; quiet is text-only. */
export function Button({
  variant = 'primary',
  loading = false,
  force,
  className,
  children,
  disabled,
  ...rest
}: ComponentPropsWithRef<'button'> & {
  variant?: Variant;
  loading?: boolean;
  /** Styleguide only: render a pseudo-class state statically. */
  force?: 'hover' | 'pressed' | 'focus';
}) {
  return (
    <button
      type="button"
      {...rest}
      className={`btn btn-${variant} ${className ?? ''}`.trim()}
      // Loading always disables, even if the caller passes disabled={false} (no double submits).
      disabled={Boolean(disabled) || loading}
      aria-busy={loading || rest['aria-busy'] || undefined}
      data-force={force}
    >
      {loading && <span className="btn-spinner" aria-hidden="true" />}
      <span>{children}</span>
    </button>
  );
}
