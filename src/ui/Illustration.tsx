import { ILLUSTRATIONS, isIllustration, WIDE_FRAMES } from './illustrations';

/**
 * A practice's line drawing (DECISIONS 2026-12-26), drawn in currentColor on a 96-unit grid.
 * Decoration: the practice's title and instructions say what it shows. A name this app doesn't
 * know draws nothing. `fit` frames a drawing lying along the ground in its own wide band.
 */
export function Illustration({
  name,
  className,
  fit = false,
}: {
  name: string | null | undefined;
  className?: string;
  fit?: boolean;
}) {
  if (!isIllustration(name)) return null;
  const top = fit ? WIDE_FRAMES[name] : undefined;
  return (
    <svg
      className={className ? `illustration ${className}` : 'illustration'}
      viewBox={top === undefined ? '0 0 96 96' : `0 ${String(top)} 96 48`}
      data-frame={top === undefined ? undefined : 'wide'}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-illustration={name}
    >
      {ILLUSTRATIONS[name].map((shape, i) =>
        typeof shape === 'string' ? (
          <path key={i} d={shape} />
        ) : (
          <circle key={i} cx={shape[0]} cy={shape[1]} r={shape[2]} />
        ),
      )}
    </svg>
  );
}
