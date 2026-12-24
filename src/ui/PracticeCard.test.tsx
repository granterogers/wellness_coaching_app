import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOUBLE_TAP_MS, LONG_PRESS_MS, PracticeCard } from './PracticeCard';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const onToggle = vi.fn();
  const onLongPress = vi.fn();
  const view = render(
    <PracticeCard
      type="yoga"
      title="Yoga"
      detail="20 minutes"
      done={false}
      onToggle={onToggle}
      onLongPress={onLongPress}
    />,
  );
  return { card: screen.getByRole('button', { name: /Yoga/ }), onToggle, onLongPress, ...view };
}

describe('PracticeCard long press', () => {
  it('calls onLongPress after holding, and swallows the click that ends the press', () => {
    const { card, onToggle, onLongPress } = setup();
    fireEvent.pointerDown(card);
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    expect(onLongPress).toHaveBeenCalledOnce();
    fireEvent.pointerUp(card);
    fireEvent.click(card);
    expect(onToggle).not.toHaveBeenCalled();
    // The next plain tap toggles again.
    fireEvent.pointerDown(card);
    fireEvent.pointerUp(card);
    fireEvent.click(card);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('is a plain tap when released early, left, or cancelled', () => {
    const { card, onToggle, onLongPress } = setup();
    for (const end of ['pointerUp', 'pointerLeave', 'pointerCancel'] as const) {
      fireEvent.pointerDown(card);
      act(() => {
        vi.advanceTimersByTime(LONG_PRESS_MS - 1);
      });
      fireEvent[end](card);
      act(() => {
        vi.advanceTimersByTime(LONG_PRESS_MS);
      });
    }
    expect(onLongPress).not.toHaveBeenCalled();
    fireEvent.click(card);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('blocks the text menu, and never fires after unmounting', () => {
    const { card, onLongPress, unmount } = setup();
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    card.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    fireEvent.pointerDown(card);
    unmount();
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    });
    expect(onLongPress).not.toHaveBeenCalled();
  });
});

describe('PracticeCard double tap', () => {
  it('ignores a tap within DOUBLE_TAP_MS of a tick, then toggles again', () => {
    const { card, onToggle } = setup();
    fireEvent.click(card);
    act(() => {
      vi.advanceTimersByTime(DOUBLE_TAP_MS - 1);
    });
    fireEvent.click(card);
    expect(onToggle).toHaveBeenCalledOnce();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    fireEvent.click(card);
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it('measures from the tick, not from an ignored tap', () => {
    const { card, onToggle } = setup();
    fireEvent.click(card);
    act(() => {
      vi.advanceTimersByTime(DOUBLE_TAP_MS - 100);
    });
    fireEvent.click(card); // ignored
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.click(card);
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it('lets a quick tap after taking a tick back put it back', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <PracticeCard type="yoga" title="Yoga" detail="20 minutes" done onToggle={onToggle} />,
    );
    const card = screen.getByRole('button', { name: /Yoga/ });
    fireEvent.click(card); // not done
    rerender(<PracticeCard type="yoga" title="Yoga" detail="20 minutes" done={false} onToggle={onToggle} />);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    fireEvent.click(card); // back
    expect(onToggle).toHaveBeenCalledTimes(2);
  });
});
