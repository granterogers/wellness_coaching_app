import type { ReactNode } from 'react';
import { BrandMark } from './Brand';

/**
 * The first thing a client sees (sign-in, onboarding): Grant's logo, large, in its own light, with
 * two orbits around it, a warm point and an accent point gliding into place on them. Decorative:
 * the rings are hidden from assistive technology; `children` (the coach's photo slot) keeps its own
 * name. Still under reduced motion (app.css).
 */
export function HeroOrbit({ children }: { children?: ReactNode }) {
  return (
    <div className="hero">
      <svg className="hero-rings" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <circle className="hero-track" cx="50" cy="50" r="47" />
        <circle className="hero-track hero-track-inner" cx="50" cy="50" r="38" />
        <g className="hero-spin">
          <circle className="hero-planet-halo" cx="50" cy="3" r="4.5" />
          <circle className="hero-planet" cx="50" cy="3" r="2.2" />
        </g>
        <g className="hero-spin-alt">
          <circle className="hero-planet-small" cx="50" cy="88" r="1.6" />
        </g>
      </svg>
      <div className="hero-core">{children ?? <BrandMark className="hero-mark" />}</div>
    </div>
  );
}
