import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Illustration } from './Illustration';
import { ILLUSTRATIONS, WIDE_FRAMES, type IllustrationName, type Shape } from './illustrations';

/**
 * A box round a shape that holds it whole: a path's points and control points (a curve stays inside
 * them), an arc's ends widened by its radius.
 */
function boundsOf(shape: Shape): { top: number; bottom: number; left: number; right: number } {
  const ys: number[] = [];
  const xs: number[] = [];
  const add = (x: number, y: number) => {
    xs.push(x);
    ys.push(y);
  };
  if (typeof shape !== 'string') {
    const [cx, cy, r] = shape;
    add(cx - r, cy - r);
    add(cx + r, cy + r);
  } else {
    const tokens = shape.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
    let x = 0;
    let y = 0;
    let startX = 0;
    let startY = 0;
    let command = '';
    let i = 0;
    const next = () => Number(tokens[i++]);
    while (i < tokens.length) {
      const token = tokens[i] ?? '';
      if (/[a-zA-Z]/.test(token)) {
        command = token;
        i++;
        if (command === 'z' || command === 'Z') {
          x = startX;
          y = startY;
          continue;
        }
      }
      const rel = command === command.toLowerCase();
      const ox = rel ? x : 0;
      const oy = rel ? y : 0;
      switch (command.toLowerCase()) {
        case 'm':
        case 'l': {
          x = ox + next();
          y = oy + next();
          if (command.toLowerCase() === 'm') {
            startX = x;
            startY = y;
            command = rel ? 'l' : 'L';
          }
          break;
        }
        case 'h':
          x = ox + next();
          break;
        case 'v':
          y = oy + next();
          break;
        case 'c':
          add(ox + next(), oy + next());
          add(ox + next(), oy + next());
          x = ox + next();
          y = oy + next();
          break;
        case 's':
        case 'q':
          add(ox + next(), oy + next());
          x = ox + next();
          y = oy + next();
          break;
        case 'a': {
          const r = Math.max(next(), next());
          next();
          next();
          next();
          add(x - r, y - r);
          add(x + r, y + r);
          x = ox + next();
          y = oy + next();
          add(x - r, y - r);
          add(x + r, y + r);
          break;
        }
        default:
          throw new Error(`unknown command ${command}`);
      }
      add(x, y);
    }
  }
  return { top: Math.min(...ys), bottom: Math.max(...ys), left: Math.min(...xs), right: Math.max(...xs) };
}

describe('wide frames', () => {
  it('hold every shape of their drawing whole, inside the 96-unit square', () => {
    for (const [name, top] of Object.entries(WIDE_FRAMES)) {
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThanOrEqual(48);
      for (const shape of ILLUSTRATIONS[name as IllustrationName]) {
        const b = boundsOf(shape);
        // A stroke's half width (under a unit at the sheet's size) is left as room.
        expect(b.top, `${name} ${String(shape)}`).toBeGreaterThanOrEqual(top + 1);
        expect(b.bottom, `${name} ${String(shape)}`).toBeLessThanOrEqual(top + 47);
        expect(b.left).toBeGreaterThanOrEqual(1);
        expect(b.right).toBeLessThanOrEqual(95);
      }
    }
  });

  it('are only for drawings that are wider than tall', () => {
    for (const [name, shapes] of Object.entries(ILLUSTRATIONS)) {
      const all = shapes.map(boundsOf);
      const height = Math.max(...all.map((b) => b.bottom)) - Math.min(...all.map((b) => b.top));
      expect(name in WIDE_FRAMES, name).toBe(height <= 46);
    }
  });

  it('frame a drawing only when asked', () => {
    const { container, rerender } = render(<Illustration name="lying-rest" />);
    const svg = () => container.querySelector('svg');
    expect(svg()?.getAttribute('viewBox')).toBe('0 0 96 96');
    expect(svg()?.hasAttribute('data-frame')).toBe(false);
    rerender(<Illustration name="lying-rest" fit />);
    expect(svg()?.getAttribute('viewBox')).toBe('0 24 96 48');
    expect(svg()?.getAttribute('data-frame')).toBe('wide');
    rerender(<Illustration name="seated" fit />);
    expect(svg()?.getAttribute('viewBox')).toBe('0 0 96 96');
    rerender(<Illustration name="nothing" fit />);
    expect(svg()).toBeNull();
  });
});
