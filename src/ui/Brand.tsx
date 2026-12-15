/**
 * The atom mark and "Grant Rogers" wordmark, as in the website header (granterogers/wellness_coaching,
 * Header.astro). The mark is the logo drawn in currentColor, so it follows the theme's accent.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <ellipse
          cx="32"
          cy="32"
          rx="27"
          ry="11"
          transform="rotate(-28 32 32)"
          strokeWidth="3.4"
          strokeDasharray="118 14"
        />
        <path d="M32 8 c-7 6 7 10 0 16 c-7 6 7 10 0 16 c-7 6 7 10 0 16" strokeWidth="4.2" />
      </g>
      <circle cx="53" cy="20.6" r="4.6" fill="currentColor" />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <BrandMark className="brand-mark" />
      <span className="brand-wordmark">Grant Rogers</span>
    </div>
  );
}
