import { ILLUSTRATIONS, isIllustration } from './illustrations';

/**
 * A practice's line drawing (DECISIONS 2026-12-26), drawn in currentColor on a 96-unit grid.
 * Decoration: the practice's title and instructions say what it shows. A name this app doesn't
 * know draws nothing.
 */
export function Illustration({ name, className }: { name: string | null | undefined; className?: string }) {
  if (!isIllustration(name)) return null;
  return (
    <svg
      className={className ? `illustration ${className}` : 'illustration'}
      viewBox="0 0 96 96"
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
