import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrbitDay, OrbitWeek, type OrbitDayData } from './Orbit';

const day = (...done: boolean[]): OrbitDayData => ({
  practices: done.map((d, i) => ({ id: `p${i}`, done: d })),
});

describe('OrbitDay', () => {
  it('is one image with the caller’s accessible label', () => {
    render(<OrbitDay day={day(true, false, false)} label="1 of 3 practices done today" />);
    expect(screen.getByRole('img', { name: '1 of 3 practices done today' })).toBeInTheDocument();
  });

  it('draws one point per practice and lights only the completed ones', () => {
    render(<OrbitDay day={day(true, false, true)} label="x" />);
    const points = screen.getAllByTestId('orbit-point');
    expect(points.map((p) => p.getAttribute('data-done'))).toEqual(['true', 'false', 'true']);
  });

  it('fills the ring in proportion to completed practices', () => {
    const { rerender } = render(<OrbitDay day={day(false, false)} label="x" />);
    const fill = () => screen.getByTestId('orbit-fill');
    const full = Number(fill().getAttribute('stroke-dasharray'));
    expect(Number(fill().getAttribute('stroke-dashoffset'))).toBeCloseTo(full);
    rerender(<OrbitDay day={day(true, false)} label="x" />);
    expect(Number(fill().getAttribute('stroke-dashoffset'))).toBeCloseTo(full / 2);
    rerender(<OrbitDay day={day(true, true)} label="x" />);
    expect(Number(fill().getAttribute('stroke-dashoffset'))).toBeCloseTo(0);
  });

  it('a day with no practices shows an empty ring, not a full one', () => {
    render(<OrbitDay day={day()} label="x" />);
    const fill = screen.getByTestId('orbit-fill');
    expect(fill.getAttribute('stroke-dashoffset')).toBe(fill.getAttribute('stroke-dasharray'));
  });

  it('a rest day is a dashed ring with no points', () => {
    render(<OrbitDay day={{ practices: [{ id: 'a', done: false }], rest: true }} label="Rest day" />);
    expect(screen.getByTestId('orbit-rest')).toBeInTheDocument();
    expect(screen.queryAllByTestId('orbit-point')).toHaveLength(0);
  });
});

describe('OrbitWeek', () => {
  it('draws seven rings with every practice point', () => {
    const week = [
      day(true),
      day(true, true),
      day(false),
      { practices: [], rest: true },
      day(),
      day(),
      day(true, false),
    ];
    render(<OrbitWeek days={week} todayIndex={2} label="This week" />);
    expect(screen.getByRole('img', { name: 'This week' })).toBeInTheDocument();
    expect(screen.getAllByTestId('orbit-point')).toHaveLength(6);
    expect(screen.getAllByTestId('orbit-rest')).toHaveLength(1);
    expect(screen.getAllByTestId('orbit-fill')).toHaveLength(6);
  });
});
