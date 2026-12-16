import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SPARK_DAYS, type SparkDay } from '@/shared/roster';
import { addDays, asLocalDate } from '@/shared/time';
import { CompletionSpark, MoodSpark } from './Spark';

const TODAY = asLocalDate('2026-12-16');

function days(count: number, over: (i: number) => Partial<SparkDay> = () => ({})): SparkDay[] {
  return Array.from({ length: count }, (_, i) => ({
    day: addDays(TODAY, i - count + 1),
    due: 2,
    done: 2,
    rest: false,
    mood: null,
    moodSum: 0,
    moodCount: 0,
    ...over(i),
  }));
}

const title = (d: SparkDay) => `${d.day}: ${String(d.done)}/${String(d.due)}`;

describe('CompletionSpark', () => {
  it('one image named by the plain fact, with a title per day', () => {
    const { container } = render(
      <CompletionSpark days={days(SPARK_DAYS)} label="28 of 28" dayTitle={title} />,
    );
    expect(screen.getByRole('img', { name: '28 of 28' })).toBeInTheDocument();
    expect(container.querySelectorAll('title')).toHaveLength(SPARK_DAYS);
  });

  it('done, partly done, none done, rest and nothing due each have their own mark', () => {
    const marks = [
      { done: 2 },
      { done: 1 },
      { done: 0 },
      { rest: true, done: 0 },
      { due: 0, done: 0 },
    ] satisfies Partial<SparkDay>[];
    const { container } = render(
      <CompletionSpark days={days(5, (i) => marks[i] ?? {})} label="x" dayTitle={title} />,
    );
    const q = (c: string) => container.querySelectorAll(`.${c}`);
    expect(q('spark-done')).toHaveLength(1);
    expect(q('spark-ring')).toHaveLength(2); // partly done and none done
    expect(q('spark-arc')).toHaveLength(1); // only partly done has an arc
    expect(q('spark-arc')[0]?.getAttribute('stroke-dasharray')).toBe('0.5 1');
    expect(q('spark-rest')).toHaveLength(1);
    expect(q('spark-free')).toHaveLength(1);
  });

  it('always 14 days wide, the latest day on the right, so rows line up', () => {
    const { container } = render(<CompletionSpark days={days(3)} label="x" dayTitle={title} />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('viewBox')).toBe(`0 0 ${String(SPARK_DAYS * 8)} 24`);
    const xs = [...container.querySelectorAll('.spark-done')].map((c) => Number(c.getAttribute('cx')));
    expect(xs).toEqual([11 * 8 + 4, 12 * 8 + 4, 13 * 8 + 4]);
  });

  it('no days at all: an empty image that still has its name', () => {
    const { container } = render(<CompletionSpark days={[]} label="Nothing due" dayTitle={title} />);
    expect(screen.getByRole('img', { name: 'Nothing due' })).toBeInTheDocument();
    expect(container.querySelectorAll('circle')).toHaveLength(0);
  });

  it('more than 14 days: only the last 14 are drawn', () => {
    const { container } = render(<CompletionSpark days={days(28)} label="x" dayTitle={title} />);
    expect(container.querySelectorAll('.spark-done')).toHaveLength(SPARK_DAYS);
  });
});

describe('MoodSpark', () => {
  const mood = (values: (number | null)[]) =>
    days(values.length, (i) => {
      const m = values[i] ?? null;
      return { mood: m, moodSum: m ?? 0, moodCount: m === null ? 0 : 1 };
    });

  it('a line per run of days with a feeling, broken where none was given', () => {
    const { container } = render(<MoodSpark days={mood([3, 4, null, 2, 5, 4])} label="x" dayTitle={title} />);
    expect(container.querySelectorAll('.spark-line')).toHaveLength(2);
    expect(container.querySelectorAll('.spark-hit-point title')).toHaveLength(5);
  });

  it('points show only where a day stands alone and on the latest day', () => {
    const { container } = render(
      <MoodSpark days={mood([3, null, 4, 5, null, null])} label="x" dayTitle={title} />,
    );
    // Day 0 stands alone; day 3 is the latest with a feeling.
    const xs = [...container.querySelectorAll('.spark-point')].map((c) => Number(c.getAttribute('cx')));
    const x0 = (SPARK_DAYS - 6) * 8;
    expect(xs).toEqual([x0 + 4, x0 + 3 * 8 + 4]);
  });

  it('higher feelings sit higher', () => {
    const { container } = render(<MoodSpark days={mood([1, null, 5])} label="x" dayTitle={title} />);
    const [low, high] = [...container.querySelectorAll('.spark-point')].map((c) =>
      Number(c.getAttribute('cy')),
    );
    expect(high).toBeLessThan(low ?? 0);
  });
});
