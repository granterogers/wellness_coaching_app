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

const C = 50;
/** Every point and halo, as rendered, stays inside the 100 × 100 viewBox. */
function expectInsideViewBox(container: HTMLElement) {
  const circles = [...container.querySelectorAll('.orbit-point, .orbit-halo')];
  expect(circles.length).toBeGreaterThan(0);
  for (const c of circles) {
    const [cx, cy, r] = ['cx', 'cy', 'r'].map((a) => Number(c.getAttribute(a)));
    expect(Math.hypot((cx ?? 0) - C, (cy ?? 0) - C) + (r ?? 0)).toBeLessThanOrEqual(C);
  }
}

describe('orbit geometry as rendered', () => {
  it('a full week, every ring with points, fits its viewBox (halos included)', () => {
    const week = Array.from({ length: 7 }, () => day(true, false, true));
    const { container } = render(<OrbitWeek days={week} todayIndex={6} label="w" />);
    expectInsideViewBox(container);
  });

  it('day and mini orbits fit their viewBox', () => {
    for (const size of ['day', 'mini'] as const) {
      const { container, unmount } = render(<OrbitDay day={day(true, true)} label="d" size={size} />);
      expectInsideViewBox(container);
      unmount();
    }
  });

  it('an unfinished arc is hidden by exactly its own dash length; a finished one shows it all', () => {
    render(<OrbitDay day={day(true, false, false, true)} label="x" />);
    const fills = screen.getAllByTestId('orbit-fill');
    const r = Number(fills[0]?.getAttribute('r'));
    const quarter = (2 * Math.PI * r) / 4;
    for (const f of fills) {
      const [dash, gap] = (f.getAttribute('stroke-dasharray') ?? '').split(' ').map(Number);
      expect(dash).toBeCloseTo(quarter, 6);
      expect(gap).toBeCloseTo(2 * Math.PI * r, 6);
      const offset = Number(f.getAttribute('stroke-dashoffset'));
      expect(offset).toBeCloseTo(f.getAttribute('data-done') === 'true' ? 0 : quarter, 6);
    }
  });

  it('the first arc of four ends at 12 o’clock: it is rotated to start at 9 o’clock', () => {
    render(<OrbitDay day={day(true, false, false, false)} label="x" />);
    expect(screen.getAllByTestId('orbit-fill')[0]?.getAttribute('transform')).toBe('rotate(-180 50 50)');
  });

  it('draws the level as a wash inside the ring only when given a glow, kept between 0 and 1', () => {
    const { container, rerender } = render(<OrbitDay day={day(true, false)} label="x" />);
    expect(screen.queryByTestId('orbit-wash')).toBeNull();
    expect(container.querySelector('svg')?.style.getPropertyValue('--orbit-glow')).toBe('');
    rerender(<OrbitDay day={day(true, false)} label="x" glow={0.4} />);
    expect(screen.getByTestId('orbit-wash')).toBeTruthy();
    expect(container.querySelector('svg')?.style.getPropertyValue('--orbit-glow')).toBe('0.4');
    rerender(<OrbitDay day={{ practices: [], rest: true }} label="x" glow={3} />);
    expect(screen.getByTestId('orbit-wash')).toBeTruthy();
    expect(container.querySelector('svg')?.style.getPropertyValue('--orbit-glow')).toBe('1');
    // A rest day is marked, so its wash stays the faintest.
    expect(container.querySelector('svg')?.getAttribute('data-rest')).toBe('true');
    rerender(<OrbitDay day={day(true, false)} label="x" glow={0.4} />);
    expect(container.querySelector('svg')?.hasAttribute('data-rest')).toBe(false);
  });

  it('refuses a week of more than seven days', () => {
    const eight = Array.from({ length: 8 }, () => day(true));
    expect(() => render(<OrbitWeek days={eight} todayIndex={0} label="w" />)).toThrow(RangeError);
  });

  it('an empty week (loading, or nothing planned) draws an empty orbit instead of failing', () => {
    render(<OrbitWeek days={[]} todayIndex={-1} label="This week" />);
    const img = screen.getByRole('img', { name: 'This week' });
    expect(img.querySelectorAll('circle')).toHaveLength(0);
  });
});

describe('a practice partly done', () => {
  const mixed: OrbitDayData = {
    practices: [
      { id: 'a', done: true },
      { id: 'b', done: true, partial: true },
      { id: 'c', done: false },
    ],
  };

  it('is half lit: its point says so and its lower half fills, and no other point does', () => {
    render(<OrbitDay day={mixed} label="x" />);
    const points = screen.getAllByTestId('orbit-point');
    expect(points.map((p) => p.getAttribute('data-done'))).toEqual(['true', 'partial', 'false']);
    const halves = screen.getAllByTestId('orbit-half');
    expect(halves).toHaveLength(1);
    // The half sits on the partly done point: its flat edge runs through the point's centre.
    const [cx, cy, r] = ['cx', 'cy', 'r'].map((a) => Number(points[1]?.getAttribute(a)));
    expect(halves[0]?.getAttribute('d')).toBe(
      `M ${(cx ?? 0) - (r ?? 0)} ${cy ?? 0} A ${r ?? 0} ${r ?? 0} 0 0 0 ${(cx ?? 0) + (r ?? 0)} ${cy ?? 0} Z`,
    );
  });

  it('fills half its arc: a whole arc for done, half for partly done, none for not yet', () => {
    render(<OrbitDay day={mixed} label="x" />);
    const fills = screen.getAllByTestId('orbit-fill');
    const dashOf = (f: Element | undefined) =>
      Number((f?.getAttribute('stroke-dasharray') ?? '').split(' ')[0]);
    const whole = dashOf(fills[0]); // the done practice's whole arc
    // How much of each arc shows: none while its dash waits before the arc's start.
    const shown = fills.map((f) =>
      Number(f.getAttribute('stroke-dashoffset')) >= dashOf(f) ? 0 : dashOf(f) / whole,
    );
    expect(shown[0]).toBeCloseTo(1, 6);
    expect(shown[1]).toBeCloseTo(0.5, 6);
    expect(shown[2]).toBeCloseTo(0, 6);
    expect(fills.map((f) => f.getAttribute('data-done'))).toEqual(['true', 'partial', 'false']);
  });

  it('raised to done, it lights in full and blooms again', () => {
    const { rerender } = render(<OrbitDay day={mixed} label="x" />);
    expect(screen.getAllByTestId('orbit-point')[1]?.hasAttribute('data-just-lit')).toBe(false);
    rerender(
      <OrbitDay
        day={{
          practices: [
            { id: 'a', done: true },
            { id: 'b', done: true },
            { id: 'c', done: false },
          ],
        }}
        label="x"
      />,
    );
    expect(screen.getAllByTestId('orbit-point')[1]?.getAttribute('data-done')).toBe('true');
    expect(screen.getAllByTestId('orbit-point')[1]?.hasAttribute('data-just-lit')).toBe(true);
    expect(screen.queryAllByTestId('orbit-half')).toHaveLength(0);
  });

  it('shows on the week’s rings too', () => {
    render(<OrbitWeek days={[mixed, day(true)]} todayIndex={1} label="w" />);
    expect(screen.getAllByTestId('orbit-half')).toHaveLength(1);
  });

  it('after a practice not yet done, the half lit is the half ending at its own point', () => {
    render(
      <OrbitDay
        day={{
          practices: [
            { id: 'a', done: false },
            { id: 'b', done: true, partial: true },
            { id: 'c', done: false },
          ],
          rest: false,
        }}
        label="x"
      />,
    );
    const fills = screen.getAllByTestId('orbit-fill');
    const [dash, gap] = (fills[1]?.getAttribute('stroke-dasharray') ?? '').split(' ').map(Number);
    const offset = Number(fills[1]?.getAttribute('stroke-dashoffset'));
    const whole = (gap ?? 0) / 3; // each of three arcs is a third of the ring (the gap is all of it)
    expect(dash).toBeCloseTo(whole / 2, 6);
    // Lit from half way along its arc to the arc's end, its point: nothing near the point before it.
    expect(-offset).toBeCloseTo(whole / 2, 6);
    expect(-offset + (dash ?? 0)).toBeCloseTo(whole, 6);
    // The practice before it shows no light at all.
    const before = fills[0];
    expect(Number(before?.getAttribute('stroke-dashoffset'))).toBeCloseTo(
      Number((before?.getAttribute('stroke-dasharray') ?? '').split(' ')[0]),
      6,
    );
  });
});
