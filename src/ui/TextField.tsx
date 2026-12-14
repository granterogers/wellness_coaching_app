import { useId, type InputHTMLAttributes, type Ref } from 'react';

/**
 * A labelled input. The hint shows until there is an error; the error lives in a live region that is
 * always in the page, so screen readers announce it when it appears. The caller's own id, class,
 * aria-describedby and aria-invalid are kept and merged, never dropped.
 */
export function TextField({
  label,
  hint,
  error,
  force,
  id: idProp,
  className,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  ref,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  ref?: Ref<HTMLInputElement>;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  force?: 'focus';
}) {
  const generated = useId();
  const id = idProp ?? generated;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const showHint = Boolean(hint) && !error;
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <input
        {...rest}
        ref={ref}
        id={id}
        className={className ? `field-input ${className}` : 'field-input'}
        aria-invalid={error ? true : invalid}
        aria-describedby={
          [describedBy, showHint ? hintId : undefined, error ? errorId : undefined]
            .filter(Boolean)
            .join(' ') || undefined
        }
        data-force={force}
      />
      {showHint && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
      <p id={errorId} className="field-error" role="alert">
        {error}
      </p>
    </div>
  );
}
