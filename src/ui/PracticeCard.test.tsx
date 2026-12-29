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
      tickLabel="Done: Yoga"
      title="Yoga"
      detail="20 minutes"
      done={false}
      onToggle={onToggle}
      onLongPress={onLongPress}
    />,
  );
  return { card: screen.getByRole('button', { name: 'Done: Yoga' }), onToggle, onLongPress, ...view };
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
      <PracticeCard
        type="yoga"
        tickLabel="Done: Yoga"
        title="Yoga"
        detail="20 minutes"
        done
        onToggle={onToggle}
      />,
    );
    const card = screen.getByRole('button', { name: 'Done: Yoga' });
    fireEvent.click(card); // not done
    rerender(
      <PracticeCard
        type="yoga"
        tickLabel="Done: Yoga"
        title="Yoga"
        detail="20 minutes"
        done={false}
        onToggle={onToggle}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(50);
    });
    fireEvent.click(card); // back
    expect(onToggle).toHaveBeenCalledTimes(2);
  });
});

describe('PracticeCard opening (option B)', () => {
  it('opens on a tap on the card, without ticking', () => {
    const onOpen = vi.fn();
    const onToggle = vi.fn();
    render(
      <PracticeCard
        type="yoga"
        tickLabel="Done: Yoga"
        title="Yoga"
        detail="20 minutes"
        done={false}
        onOpen={onOpen}
        onToggle={onToggle}
      />,
    );
    const open = screen.getByRole('button', { name: /^Yoga/ });
    expect(open).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(open);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('shows Start only for a guided practice, under its own name', () => {
    const onStart = vi.fn();
    const { rerender } = render(
      <PracticeCard type="breathwork" tickLabel="Done: Box" title="Box" detail="5 minutes" done={false} />,
    );
    expect(screen.queryByRole('button', { name: 'Start Box' })).toBeNull();
    rerender(
      <PracticeCard
        type="breathwork"
        tickLabel="Done: Box"
        title="Box"
        detail="5 minutes"
        done={false}
        start={{ label: 'Start', name: 'Start Box', onStart }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start Box' }));
    expect(onStart).toHaveBeenCalledOnce();
  });

  it('says when it suits best in words, beside a sun or a moon', () => {
    const { container, rerender } = render(
      <PracticeCard
        type="meditation"
        tickLabel="Done: Rest"
        title="Rest"
        detail="20 minutes"
        done={false}
        daypart={{ kind: 'night', label: 'Night-time' }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Rest, Night-time · 20 minutes' })).toBeInTheDocument();
    expect(container.querySelector('.practice-daypart[data-daypart="night"] svg')).not.toBeNull();
    rerender(
      <PracticeCard type="meditation" tickLabel="Done: Rest" title="Rest" detail="20 minutes" done={false} />,
    );
    expect(container.querySelector('.practice-daypart')).toBeNull();
  });
});

describe('PracticeCard partly done', () => {
  const card = (done: boolean, partial?: boolean) => (
    <PracticeCard
      type="yoga"
      tickLabel="Done: Yoga"
      title="Yoga"
      detail="20 minutes · Partly done"
      done={done}
      {...(partial === undefined ? {} : { partial })}
    />
  );
  const point = (c: HTMLElement) => c.querySelector('.practice-point');

  it('half lights its point, as the orbit does, and still counts as ticked', () => {
    const { container } = render(card(true, true));
    expect(point(container)?.getAttribute('data-done')).toBe('partial');
    expect(screen.getByRole('button', { name: 'Done: Yoga' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('done in full lights it in full; not ticked leaves it unlit', () => {
    const { container, rerender } = render(card(true));
    expect(point(container)?.getAttribute('data-done')).toBe('true');
    rerender(card(false));
    expect(point(container)?.getAttribute('data-done')).toBe('false');
  });

  it('raised from partly done to done, it lights in full and blooms again', () => {
    const { container, rerender } = render(card(true, true));
    expect(point(container)?.hasAttribute('data-just-lit')).toBe(false);
    rerender(card(true, false));
    expect(point(container)?.getAttribute('data-done')).toBe('true');
    expect(point(container)?.hasAttribute('data-just-lit')).toBe(true);
  });
});
