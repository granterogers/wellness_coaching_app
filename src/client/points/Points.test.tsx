import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from 'i18next';
import { levelOf } from '@/shared/points';
import type { Progress } from '@/shared/progress';
import { GAINED_MS, PointsLine } from './Points';

const at = (points: number): Progress => ({ points, level: levelOf(points), streak: null });
const gainedText = (root: HTMLElement) => root.querySelector('.points-gained')?.textContent ?? null;

beforeEach(async () => {
  vi.useFakeTimers();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('PointsLine', () => {
  it('shows what was just earned, for a moment', () => {
    const { container, rerender } = render(<PointsLine progress={at(390)} />);
    expect(gainedText(container)).toBeNull();
    rerender(<PointsLine progress={at(400)} />);
    expect(gainedText(container)).toBe('+10');
    act(() => {
      vi.advanceTimersByTime(GAINED_MS - 1);
    });
    expect(gainedText(container)).toBe('+10');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(gainedText(container)).toBeNull();
  });

  it('an earlier "+N" going never takes a newer one with it', () => {
    // The earlier timer can fire after the newer "+N" is set and before the render that clears it
    // (a tick just as the last "+N" goes, on a busy page): here it is never cleared, so it fires.
    vi.spyOn(globalThis, 'clearTimeout').mockImplementation(() => undefined);
    const { container, rerender } = render(<PointsLine progress={at(390)} />);
    rerender(<PointsLine progress={at(400)} />);
    act(() => {
      vi.advanceTimersByTime(GAINED_MS - 100);
    });
    rerender(<PointsLine progress={at(420)} />);
    expect(gainedText(container)).toBe('+20');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(gainedText(container)).toBe('+20');
    act(() => {
      vi.advanceTimersByTime(GAINED_MS - 100);
    });
    expect(gainedText(container)).toBeNull();
  });
});
