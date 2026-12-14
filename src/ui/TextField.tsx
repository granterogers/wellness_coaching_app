import { useId, type InputHTMLAttributes } from 'react';

export function TextField({
  label,
  hint,
  error,
  force,
  id: idProp,
  className,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string;
  error?: string;
  force?: 'focus';
}) {
  const generated = useId();
  const id = idProp ?? generated;
  const message = error || hint;
  const messageId = `${id}-message`;
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <input
        {...rest}
        id={id}
        className={className ? `field-input ${className}` : 'field-input'}
        aria-invalid={error ? true : invalid}
        aria-describedby={
          [describedBy, message ? messageId : undefined].filter(Boolean).join(' ') || undefined
        }
        data-force={force}
      />
      {message && (
        <p id={messageId} className={error ? 'field-error' : 'field-hint'}>
          {message}
        </p>
      )}
    </div>
  );
}
