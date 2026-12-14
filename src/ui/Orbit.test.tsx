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

  it('lights one arc per completed practice, ending at that practice, in any order', () => {
    const lit = () =>
      screen
        .getAllByTestId('orbit-fill')
        .map((f) => (Number(f.getAttribute('stroke-dashoffset')) === 0 ? 'lit' : 'dark'));
    const { rerender } = render(<OrbitDay day={day(false, false, false)} label="x" />);
    expect(lit()).toEqual(['dark', 'dark', 'dark']);
    rerender(<OrbitDay day={day(true, false, true)} label="x" />);
    expect(lit()).toEqual(['lit', 'dark', 'lit']);
    rerender(<OrbitDay day={day(true, true, true)} label="x" />);
    expect(lit()).toEqual(['lit', 'lit', 'lit']);
  });

  it('a day with no practices shows an empty ring with no arcs', () => {
    render(<OrbitDay day={day()} label="x" />);
    expect(screen.queryAllByTestId('orbit-fill')).toHaveLength(0);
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
