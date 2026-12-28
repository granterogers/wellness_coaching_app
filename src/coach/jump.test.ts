// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { JUMP_WAIT_MS, SETTLE_MS, jumpTo, useJumpTo } from './jump';

// jsdom lays nothing out: each element's top is what the test says, and scrolls are recorded.
const tops = new Map<Element, number>();
let scrolled: Element[];
let scrolledBy: number[];
const stops: (() => void)[] = [];
const jump = (selector: string, wait?: number) => {
  const stop = jumpTo(selector, wait);
  stops.push(stop);
  return stop;
};

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  });
  scrolled = [];
  scrolledBy = [];
  tops.clear();
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
    tops.set(this, 0);
  };
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const top = tops.get(this) ?? 0;
    const bottom = this.classList.contains('coach-bar') ? 60 : top + 20;
    return { top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top } as DOMRect;
  };
  window.scrollBy = ((_x: number, y: number) => {
    scrolledBy.push(y);
    for (const [el, top] of tops) tops.set(el, top - y);
  }) as typeof window.scrollBy;
  document.body.innerHTML = '';
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
});

const heading = () => document.querySelector('h2') as HTMLElement;

describe('jumpTo', () => {
  it('brings a part already drawn into view and focuses its heading', () => {
    document.body.innerHTML = '<section class="part"><h2>Sessions</h2><p>…</p></section>';
    jump('.part');
    expect(document.activeElement).toBe(heading());
    expect(heading().tabIndex).toBe(-1);
    expect(scrolled).toEqual([heading()]);
  });

  it('lands the heading just under the coach bar, however tall the bar is', () => {
    document.body.innerHTML =
      '<header class="coach-bar"></header><section class="part"><h2>Notes</h2></section>';
    jump('.part');
    // Scrolled to the top, then back by the bar's height (60): the heading's top is at 60, not under it.
    expect(scrolledBy).toEqual([-60]);
    expect(heading().getBoundingClientRect().top).toBe(60);
  });

  it('a heading named directly is the one focused; one that already takes focus keeps its tabindex', () => {
    document.body.innerHTML = '<h2 id="t" tabindex="0">Invite</h2>';
    jump('#t');
    expect(document.activeElement?.id).toBe('t');
    expect(heading().tabIndex).toBe(0);
  });

  it('waits for a part still loading, then jumps', async () => {
    jump('.part');
    expect(scrolled).toEqual([]);
    document.body.insertAdjacentHTML('beforeend', '<section class="part"><h2>Notes</h2></section>');
    await vi.waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Notes');
    });
  });

  it('gives up quietly when the part never comes', async () => {
    jump('.part');
    vi.advanceTimersByTime(JUMP_WAIT_MS);
    document.body.insertAdjacentHTML('beforeend', '<section class="part"><h2>Late</h2></section>');
    await Promise.resolve();
    expect(scrolled).toEqual([]);
    expect(document.activeElement).toBe(document.body);
  });

  it.each(['wheel', 'touchstart', 'keydown', 'pointerdown'])(
    'the coach doing anything (%s) before the part arrives: it then neither moves nor takes focus',
    async (input) => {
      jump('.part');
      dispatchEvent(new Event(input));
      document.body.insertAdjacentHTML('beforeend', '<section class="part"><h2>Members</h2></section>');
      await Promise.resolve();
      expect(scrolled).toEqual([]);
      expect(document.activeElement).toBe(document.body);
    },
  );

  it('a field the coach has focused keeps focus when the part arrives', async () => {
    document.body.innerHTML = '<input id="email" />';
    (document.getElementById('email') as HTMLInputElement).focus();
    jump('.part');
    document.body.insertAdjacentHTML('beforeend', '<section class="part"><h2>Members</h2></section>');
    await Promise.resolve();
    expect(document.activeElement?.id).toBe('email');
    expect(scrolled).toEqual([]);
  });

  it('keeps the part in place while something above it grows, without the page growing', () => {
    document.body.innerHTML = '<section class="part"><h2>Notes</h2></section>';
    jump('.part');
    expect(scrolled).toHaveLength(1);
    // Sessions load above it: the heading is pushed down; the next frame puts it back.
    tops.set(heading(), 400);
    vi.advanceTimersByTime(20);
    expect(scrolled).toHaveLength(2);
    expect(heading().getBoundingClientRect().top).toBe(0);
  });

  it.each(['wheel', 'touchstart', 'keydown', 'pointerdown'])(
    'stops holding once the coach moves (%s), and after it has settled',
    (input) => {
      document.body.innerHTML = '<section class="part"><h2>Notes</h2></section>';
      jump('.part');
      dispatchEvent(new Event(input));
      tops.set(heading(), 400);
      vi.advanceTimersByTime(20);
      expect(scrolled).toHaveLength(1);

      // A fresh jump (focus back on the page) holds only until it has settled.
      heading().blur();
      jump('.part');
      expect(scrolled).toHaveLength(2);
      vi.advanceTimersByTime(SETTLE_MS + 20);
      tops.set(heading(), 400);
      vi.advanceTimersByTime(20);
      expect(scrolled).toHaveLength(2);
    },
  );

  it('stopping it removes its listeners: a later input or growth changes nothing', () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    document.body.innerHTML = '<section class="part"><h2>Notes</h2></section>';
    jump('.part')();
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual([
      'keydown',
      'pointerdown',
      'touchstart',
      'wheel',
    ]);
    tops.set(heading(), 400);
    vi.advanceTimersByTime(20);
    expect(scrolled).toHaveLength(1);
    remove.mockRestore();
  });
});

describe('useJumpTo', () => {
  it('waits until the page is ready, and does nothing without a part', () => {
    document.body.innerHTML = '<section class="part"><h2>Notes</h2></section>';
    const { rerender, unmount } = renderHook(
      ({ ready }) => {
        useJumpTo('.part', ready);
      },
      { initialProps: { ready: false } },
    );
    expect(scrolled).toEqual([]);
    rerender({ ready: true });
    expect(document.activeElement).toBe(heading());
    unmount();
    renderHook(() => {
      useJumpTo(undefined);
    });
    expect(scrolled).toHaveLength(1);
  });
});
