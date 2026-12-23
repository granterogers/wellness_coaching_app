import { afterEach, describe, expect, it, vi } from 'vitest';
import { haptic, VIBRATION, webHaptics } from './haptics';

describe('haptics', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (HTMLInputElement.prototype as { switch?: boolean }).switch;
  });

  it('vibrates where the browser can, a length for each kind of moment', () => {
    const vibrate = vi.fn(() => true);
    for (const kind of ['tick', 'select', 'snap', 'long'] as const) {
      haptic(kind, { navigator: { vibrate }, document });
      expect(vibrate).toHaveBeenLastCalledWith(VIBRATION[kind]);
    }
    expect(vibrate).toHaveBeenCalledTimes(4);
  });

  it('ticking a practice vibrates for 10 ms', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    webHaptics.tick();
    expect(vibrate).toHaveBeenCalledWith(10);
  });

  it('every kind goes through the same adapter', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    webHaptics.select();
    webHaptics.snap();
    webHaptics.long();
    expect(vibrate.mock.calls).toEqual([[VIBRATION.select], [VIBRATION.snap], [VIBRATION.long]]);
  });

  it('a refused vibration is no error', () => {
    const vibrate = vi.fn(() => {
      throw new Error('not in a gesture');
    });
    expect(() => {
      haptic('tick', { navigator: { vibrate }, document });
    }).not.toThrow();
  });

  it('on iOS (a switch, no vibration) clicks a hidden switch through its label, then removes it', () => {
    (HTMLInputElement.prototype as { switch?: boolean }).switch = false;
    const clicks: { hidden: boolean; ariaHidden: string | null; switchAttr: boolean; tab: number }[] = [];
    const listener = (e: Event) => {
      const label = e.target instanceof HTMLLabelElement ? e.target : null;
      if (!label) return;
      const input = label.querySelector('input');
      clicks.push({
        hidden: label.hidden === true,
        ariaHidden: label.getAttribute('aria-hidden'),
        switchAttr: input?.hasAttribute('switch') ?? false,
        tab: input?.tabIndex ?? 0,
      });
    };
    document.addEventListener('click', listener, true);
    const before = document.body.innerHTML;
    haptic('tick', { navigator: {}, document });
    document.removeEventListener('click', listener, true);
    expect(clicks).toEqual([{ hidden: true, ariaHidden: 'true', switchAttr: true, tab: -1 }]);
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(document.body);
  });

  it('with neither, does nothing', () => {
    const before = document.body.innerHTML;
    expect(() => {
      haptic('tick', { navigator: {}, document });
      haptic('tick', {});
    }).not.toThrow();
    expect(document.body.innerHTML).toBe(before);
  });
});
