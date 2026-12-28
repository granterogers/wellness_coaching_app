// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JUMP_WAIT_MS, SETTLE_MS, jumpTo } from './jump';

/** jsdom draws nothing: a ResizeObserver whose callback the test calls when "the page grows". */
let grow: () => void = () => undefined;
class FakeResizeObserver {
  constructor(cb: () => void) {
    grow = cb;
  }
  observe() {}
  disconnect() {
    grow = () => undefined;
  }
}

describe('jumpTo', () => {
  let scrolled: Element[];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    document.body.innerHTML = '';
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('brings a part already drawn into view and focuses its heading', () => {
    document.body.innerHTML = '<section class="part"><h2>Sessions</h2><p>…</p></section>';
    const stop = jumpTo('.part');
    const heading = document.querySelector('h2');
    expect(document.activeElement).toBe(heading);
    expect(heading?.tabIndex).toBe(-1);
    expect(scrolled).toEqual([heading]);
    stop();
  });

  it('a heading named directly is the one focused; one that already takes focus keeps its tabindex', () => {
    document.body.innerHTML = '<h2 id="t" tabindex="0">Invite</h2>';
    jumpTo('#t')();
    expect(document.activeElement?.id).toBe('t');
    expect(document.getElementById('t')?.tabIndex).toBe(0);
  });

  it('waits for a part still loading, then jumps', async () => {
    jumpTo('.part');
    expect(scrolled).toEqual([]);
    document.body.insertAdjacentHTML('beforeend', '<section class="part"><h2>Notes</h2></section>');
    await vi.waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Notes');
    });
  });

  it('gives up quietly when the part never comes', async () => {
    jumpTo('.part');
    vi.advanceTimersByTime(JUMP_WAIT_MS);
    document.body.insertAdjacentHTML('beforeend', '<section class="part"><h2>Late</h2></section>');
    await Promise.resolve();
    await new Promise((r) => {
      queueMicrotask(() => {
        r(undefined);
      });
    });
    expect(scrolled).toEqual([]);
    expect(document.activeElement).toBe(document.body);
  });

  it('keeps the part in view while the page above it grows, until the coach moves or it settles', () => {
    document.body.innerHTML = '<section class="part"><h2>Notes</h2></section>';
    jumpTo('.part');
    grow();
    expect(scrolled).toHaveLength(2);
    dispatchEvent(new Event('wheel'));
    grow();
    expect(scrolled).toHaveLength(2);

    jumpTo('.part');
    vi.advanceTimersByTime(SETTLE_MS);
    grow();
    expect(scrolled).toHaveLength(3);
  });
});
