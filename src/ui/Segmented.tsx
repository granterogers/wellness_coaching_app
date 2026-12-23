import { useId, type ReactNode } from 'react';
import { webHaptics } from '@/adapters/haptics';

/**
 * A small single-choice group drawn as segments (e.g. Light / Dark / Device). Native radios in a
 * fieldset, so arrow keys, one Tab stop and the group name work as screen-reader users expect.
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  className = 'segmented',
  segmentClassName = 'segment',
}: {
  label: string;
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  segmentClassName?: string;
}) {
  const name = useId();
  return (
    <fieldset className={className}>
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label key={o.value} className={segmentClassName}>
          <input
            type="radio"
            className="segment-input"
            name={name}
            value={o.value}
            checked={o.value === value}
            onChange={() => {
              webHaptics.select();
              onChange(o.value);
            }}
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}
