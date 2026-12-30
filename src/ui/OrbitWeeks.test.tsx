import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DayMark } from '@/shared/progressView';
import { OrbitWeeks, WeekRing } from './OrbitWeeks';

const week = (days: DayMark[]) => render(<WeekRing days={days} current={false} />).container;

describe('OrbitWeeks', () => {
  it('lights the days practised, half lights a day partly done, and fills their slices', () => {
    const c = week(['done', 'partial', 'open', 'rest', 'free', 'future', 'before']);
    const points = c.querySelectorAll('[data-testid="weekring-point"]');
    expect([...points].map((p) => p.getAttribute('data-done'))).toEqual(['true', 'partial', 'false']);
    expect(c.querySelectorAll('.orbit-half')).toHaveLength(1);
    // One slice for the day done and one (half) for the day partly done; none for the rest.
    expect(c.querySelectorAll('[data-testid="weekring-fill"]')).toHaveLength(2);
    expect(c.querySelectorAll('[data-testid="weekring-rest"]')).toHaveLength(1);
    expect(c.querySelectorAll('.orbit-weekring-free')).toHaveLength(1);
  });

  it('draws nothing for days ahead or before coaching, and is hidden from assistive tech', () => {
    const c = week(['before', 'before', 'future', 'future', 'future', 'future', 'future']);
    expect(c.querySelectorAll('[data-testid="weekring-point"]')).toHaveLength(0);
    expect(c.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('marks the current week, and names each week in a labelled list', () => {
    render(
      <OrbitWeeks
        label="Your last twelve weeks"
        weeks={[
          {
            key: 'a',
            days: Array<DayMark>(7).fill('done'),
            current: false,
            label: 'Week of 7 December: 7 days',
            caption: '7 Dec',
          },
          {
            key: 'b',
            days: Array<DayMark>(7).fill('free'),
            current: true,
            label: 'This week: a quiet week',
            caption: '14 Dec',
          },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Your last twelve weeks' });
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Week of 7 December: 7 days');
    expect(items[1]).toHaveAttribute('data-current');
    expect(list.querySelector('[data-current] svg')).toHaveAttribute('data-current');
  });
});
