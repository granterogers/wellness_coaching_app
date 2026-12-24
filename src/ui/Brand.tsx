/**
 * Grant's logo (the meditating figure in the atom's orbits) and the "Grant Rogers Wellness"
 * wordmark, as in the website header (granterogers/wellness_coaching, Header.astro). The logo is
 * public/brand/logo.svg drawn as a CSS mask, so it is never in the JavaScript bundle, the service
 * worker keeps it for offline use, and its colour is the `--color-logo` token. It is decoration:
 * the wordmark beside it, or the screen's own heading, names the page.
 */
export function BrandMark({ className }: { className?: string }) {
  return <span className={className ? `logo ${className}` : 'logo'} aria-hidden="true" />;
}

/** The logo and the name. On narrow screens "Wellness" sits under "Grant Rogers", small and set wide. */
export function Brand() {
  return (
    <div className="brand">
      <BrandMark className="brand-mark" />
      <span className="brand-wordmark">
        <span>Grant Rogers</span> <span className="brand-sub">Wellness</span>
      </span>
    </div>
  );
}
