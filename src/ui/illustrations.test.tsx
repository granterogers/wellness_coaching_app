import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Illustration } from './Illustration';
import { ILLUSTRATIONS, WIDE_FRAMES, type IllustrationName, type Shape } from './illustrations';

/**
 * A box round a shape that holds it whole: a path's points, its curves traced along their length
 * (64 steps each, finer than a stroke's width), an arc's ends widened by its radius.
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
    const trace = (at: (t: number) => number[]) => {
      for (let step = 1; step < 64; step++) {
        const [px, py] = at(step / 64);
        add(px ?? 0, py ?? 0);
      }
    };
    // The second control point of the curve just drawn, for a smooth curve after it.
    let lastControl: [number, number] | null = null;
    let control: [number, number] | null = null;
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
      lastControl = control;
      control = null;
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
        case 's': {
          // A smooth curve's first control point mirrors the last curve's second one.
          const smooth = command.toLowerCase() === 's';
          const c1 = smooth
            ? lastControl
              ? [2 * x - lastControl[0], 2 * y - lastControl[1]]
              : [x, y]
            : [ox + next(), oy + next()];
          const c2 = [ox + next(), oy + next()];
          const end = [ox + next(), oy + next()];
          trace((t) => {
            const u = 1 - t;
            return [
              u * u * u * x +
                3 * u * u * t * (c1[0] ?? 0) +
                3 * u * t * t * (c2[0] ?? 0) +
                t * t * t * (end[0] ?? 0),
              u * u * u * y +
                3 * u * u * t * (c1[1] ?? 0) +
                3 * u * t * t * (c2[1] ?? 0) +
                t * t * t * (end[1] ?? 0),
            ];
          });
          x = end[0] ?? 0;
          y = end[1] ?? 0;
          control = [c2[0] ?? 0, c2[1] ?? 0];
          break;
        }
        case 'q': {
          const c = [ox + next(), oy + next()];
          const end = [ox + next(), oy + next()];
          trace((t) => {
            const u = 1 - t;
            return [
              u * u * x + 2 * u * t * (c[0] ?? 0) + t * t * (end[0] ?? 0),
              u * u * y + 2 * u * t * (c[1] ?? 0) + t * t * (end[1] ?? 0),
            ];
          });
          x = end[0] ?? 0;
          y = end[1] ?? 0;
          break;
        }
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
