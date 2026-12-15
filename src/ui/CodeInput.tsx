import { useEffect, useId, useRef, useState } from 'react';
import { CODE_LENGTH, isCompleteCode, normaliseCode } from '@/shared/join';

/**
 * One real input for the 6-digit code (brief §5): numeric keypad, iOS/Android one-time-code
 * autofill, paste of "123 456", and auto-submit at six digits. The six boxes are drawn from its
 * value and hidden from assistive tech, so "auto-advance" is just typing into one field.
 */
export function CodeInput({
  label,
  value,
  onChange,
  onComplete,
  error,
  notice,
  hint,
  busy,
  focusOnMount,
  focusKey,
}: {
  label: string;
  value: string;
  onChange: (code: string) => void;
  onComplete: (code: string) => void;
  error?: string | undefined;
  /** A message that isn't about the code (offline): shown and announced in the same place as an
   * error, but the field is not marked invalid, the code stays as typed and focus is left alone
   * (an error takes focus and selects the code). An error wins. */
  notice?: string | undefined;
  hint?: string | undefined;
  /** Checking the code: read-only rather than disabled, so iOS keeps the field focused and the
   * keyboard open. */
  busy?: boolean | undefined;
  /** The code step exists only to type the code, so it takes focus when it appears. */
  focusOnMount?: boolean;
  /** Changing it moves focus back to the field (after a new code is sent). */
  focusKey?: number | undefined;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const message = error ?? notice;
  const [focused, setFocused] = useState(false);
  const active = Math.min(value.length, CODE_LENGTH - 1);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusOnMount) ref.current?.focus();
  }, [focusOnMount]);
  const firstFocusKey = useRef(focusKey);
  useEffect(() => {
    if (focusKey !== firstFocusKey.current) ref.current?.focus();
  }, [focusKey]);
  // After a refusal the next keystroke or autofill replaces the old code; after "enter all 6
  // digits" the caret goes back to the end so nothing typed is lost.
  useEffect(() => {
    const input = ref.current;
    if (!error || !input) return;
    input.focus();
    if (isCompleteCode(value)) input.select();
    else input.setSelectionRange(value.length, value.length);
  }, [error, value]);

  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <div className="code" data-focused={focused || undefined} data-invalid={error ? true : undefined}>
        <input
          id={id}
          className="code-input"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          enterKeyHint="go"
          pattern="[0-9]*"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          ref={ref}
          readOnly={busy}
          aria-busy={busy || undefined}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={(message ? errorId : hint ? hintId : '') || undefined}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
          onChange={(e) => {
            const next = normaliseCode(e.target.value);
            onChange(next);
            if (isCompleteCode(next) && next !== value) onComplete(next);
          }}
        />
        <div className="code-boxes" aria-hidden="true">
          {Array.from({ length: CODE_LENGTH }, (_, i) => (
            <span key={i} className="code-box" data-active={focused && i === active ? true : undefined}>
              {value[i] ?? ''}
            </span>
          ))}
        </div>
      </div>
      {hint && !message && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
      <p id={errorId} className="field-error" role="alert">
        {message}
      </p>
    </div>
  );
}
