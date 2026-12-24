import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installPress, PRESS_MOVE, TAP_HOLD, TOUCH_DELAY } from './press';

function pointer(type: string, target: EventTarget, init: Partial<PointerEventInit> = {}) {
  // jsdom has no PointerEvent constructor everywhere: a MouseEvent with the pointer fields.
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0, ...init });
  Object.assign(event, {
    pointerId: init.pointerId ?? 1,
    isPrimary: init.isPrimary ?? true,
    pointerType: init.pointerType ?? 'mouse',
  });
  target.dispatchEvent(event);
}

describe('press feedback', () => {
  let stop: () => void;
  beforeEach(() => {
    document.body.innerHTML = `
      <button id="b"><span id="inner">Tick</span></button>
      <button id="off" disabled>Off</button>
      <button id="aria" aria-disabled="true">Closed</button>
      <a id="link" href="/week">Week</a>
      <p id="text">Words</p>
      <label class="segment" id="seg"><input type="radio" name="t" />Dark</label>`;
    stop = installPress(document);
  });
  afterEach(() => {
    stop();
    document.body.innerHTML = '';
  });
  const el = (id: string) => document.getElementById(id) as HTMLElement;

  it('marks what the finger is on at its first contact, and lets go on release', () => {
    pointer('pointerdown', el('inner'));
    expect(el('b')).toHaveAttribute('data-pressed');
    pointer('pointerup', el('inner'));
    expect(el('b')).not.toHaveAttribute('data-pressed');
  });

  it('marks links and segments too, never plain text or a disabled control', () => {
    pointer('pointerdown', el('link'));
    expect(el('link')).toHaveAttribute('data-pressed');
    pointer('pointerdown', el('seg'));
    expect(el('link')).not.toHaveAttribute('data-pressed');
    expect(el('seg')).toHaveAttribute('data-pressed');
    for (const id of ['text', 'off', 'aria']) {
      pointer('pointerdown', el(id));
      expect(document.querySelector('[data-pressed]')).toBeNull();
    }
  });

  it('a press that travels becomes a scroll and lets go; a small wobble does not', () => {
    pointer('pointerdown', el('b'), { clientX: 10, clientY: 10 });
    pointer('pointermove', el('b'), { clientX: 10 + PRESS_MOVE - 2, clientY: 10 });
    expect(el('b')).toHaveAttribute('data-pressed');
    pointer('pointermove', el('b'), { clientX: 10, clientY: 10 + PRESS_MOVE + 1 });
    expect(el('b')).not.toHaveAttribute('data-pressed');
  });

  it('lets go when the browser takes the gesture over (a pan), or the window loses focus', () => {
    pointer('pointerdown', el('b'));
    pointer('pointercancel', el('b'));
    expect(el('b')).not.toHaveAttribute('data-pressed');
    pointer('pointerdown', el('b'));
    window.dispatchEvent(new Event('blur'));
    expect(el('b')).not.toHaveAttribute('data-pressed');
  });

  it('ignores a second finger and other mouse buttons', () => {
    pointer('pointerdown', el('b'), { isPrimary: false });
    pointer('pointerdown', el('b'), { button: 2 });
    expect(el('b')).not.toHaveAttribute('data-pressed');
  });

  it('stops listening when asked', () => {
    stop();
    pointer('pointerdown', el('b'));
    expect(el('b')).not.toHaveAttribute('data-pressed');
    stop = () => undefined;
  });
});

describe('press feedback for a finger', () => {
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <button id="b">Tick</button>
      <label id="check"><input type="checkbox" />Gentle reminders</label>`;
    stop = installPress(document);
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });
  const el = (id: string) => document.getElementById(id) as HTMLElement;
  const touch = { pointerType: 'touch' } as const;

  it('sinks only once the finger has rested, so a scroll starting on it shows nothing', () => {
    pointer('pointerdown', el('b'), touch);
    vi.advanceTimersByTime(TOUCH_DELAY - 1);
    expect(el('b')).not.toHaveAttribute('data-pressed');
    vi.advanceTimersByTime(1);
    expect(el('b')).toHaveAttribute('data-pressed');
    pointer('pointerup', el('b'), touch);
    expect(el('b')).not.toHaveAttribute('data-pressed');
  });

  it('a scroll (travel or a cancel) before then never marks it', () => {
    pointer('pointerdown', el('b'), touch);
    pointer('pointermove', el('b'), { ...touch, clientY: PRESS_MOVE + 1 });
    vi.advanceTimersByTime(TOUCH_DELAY * 2);
    expect(el('b')).not.toHaveAttribute('data-pressed');
    pointer('pointerdown', el('b'), touch);
    pointer('pointercancel', el('b'), touch);
    vi.advanceTimersByTime(TOUCH_DELAY * 2);
    expect(el('b')).not.toHaveAttribute('data-pressed');
  });

  it('a quick tap still shows the press, for a moment', () => {
    pointer('pointerdown', el('b'), touch);
    vi.advanceTimersByTime(TOUCH_DELAY / 2);
    pointer('pointerup', el('b'), touch);
    expect(el('b')).toHaveAttribute('data-pressed');
    vi.advanceTimersByTime(TAP_HOLD);
    expect(el('b')).not.toHaveAttribute('data-pressed');
  });

  it('a new press lets a held tap go at once, and so does stopping', () => {
    pointer('pointerdown', el('b'), touch);
    pointer('pointerup', el('b'), touch);
    expect(el('b')).toHaveAttribute('data-pressed');
    pointer('pointerdown', el('check'));
    expect(el('b')).not.toHaveAttribute('data-pressed');
    expect(el('check')).toHaveAttribute('data-pressed');
    pointer('pointerup', el('check'));
    pointer('pointerdown', el('b'), touch);
    pointer('pointerup', el('b'), touch);
    stop();
    expect(el('b')).not.toHaveAttribute('data-pressed');
  });

  it('a label round a checkbox is pressable', () => {
    pointer('pointerdown', el('check').querySelector('input') as HTMLElement);
    expect(el('check')).toHaveAttribute('data-pressed');
  });
});
