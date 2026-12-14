import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MOODS, PRACTICE_TYPES } from '@/shared/practice';
import { MoodGlyph, PracticeGlyph } from './Glyph';

describe('glyphs', () => {
  it.each(PRACTICE_TYPES)('%s has a line glyph', (type) => {
    const { container } = render(<PracticeGlyph type={type} />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg?.getAttribute('fill')).toBe('none');
    expect(svg?.getAttribute('stroke-linecap')).toBe('round');
    expect(svg?.querySelectorAll('path, circle').length).toBeGreaterThan(0);
  });

  it('every practice glyph is drawn differently', () => {
    const shapes = PRACTICE_TYPES.map((type) => render(<PracticeGlyph type={type} />).container.innerHTML);
    expect(new Set(shapes).size).toBe(PRACTICE_TYPES.length);
  });

  it.each(MOODS)('mood %i has its own glyph', (mood) => {
    const { container } = render(<MoodGlyph mood={mood} />);
    expect(container.querySelectorAll('path, circle').length).toBeGreaterThan(1);
  });

  it('mood glyphs are all different', () => {
    const shapes = MOODS.map((mood) => render(<MoodGlyph mood={mood} />).container.innerHTML);
    expect(new Set(shapes).size).toBe(5);
  });

  it('is hidden from assistive tech unless given a label', () => {
    const { container } = render(<PracticeGlyph type="yoga" />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    render(<PracticeGlyph type="strength" label="Strength" />);
    expect(screen.getByRole('img', { name: 'Strength' })).toBeInTheDocument();
  });
});
