import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HeroOrbit } from './HeroOrbit';

describe('HeroOrbit', () => {
  it('its orbits are decoration only: hidden from assistive tech and never focusable', () => {
    const { container } = render(<HeroOrbit />);
    const rings = container.querySelector('svg.hero-rings');
    expect(rings).not.toBeNull();
    expect(rings).toHaveAttribute('aria-hidden', 'true');
    expect(rings).toHaveAttribute('focusable', 'false');
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('shows the brand mark at its centre by default', () => {
    const { container } = render(<HeroOrbit />);
    expect(container.querySelector('.hero-core .hero-mark')).not.toBeNull();
  });

  it('shows what it is given at its centre instead, keeping its name', () => {
    render(
      <HeroOrbit>
        <div role="img" aria-label="Grant" />
      </HeroOrbit>,
    );
    expect(screen.getByRole('img', { name: 'Grant' }).closest('.hero-core')).not.toBeNull();
  });
});
