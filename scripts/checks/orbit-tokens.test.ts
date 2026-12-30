// The orbit's stroke is set in viewBox units per size (tokens.css), so it only renders at
// --orbit-stroke if each `--orbit-sw-<size>` matches its `--orbit-<size>`. A size change without
// its stroke would silently thicken or thin the rings. One declared exception: the week orbit
// shrinks with its container below 288 px (`min(var(--orbit-week), 100%)`), and its strokes, points
// and halos shrink with it (about 1.2 px at 276 px of content width).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);
const token = (name: string): string => {
  const m = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(css);
  if (!m?.[1]) throw new Error(`${name} missing from tokens.css`);
  return m[1].trim();
};
const px = (name: string) => Number(/^([\d.]+)px$/.exec(token(name))?.[1] ?? NaN);

describe('orbit stroke tokens', () => {
  it.each(['day', 'week', 'mini', 'weekring'])(
    '--orbit-sw-%s renders at --orbit-stroke on a 100-unit viewBox',
    (size) => {
      const m = /^calc\(([\d.]+) \* 100 \/ ([\d.]+)\)$/.exec(token(`--orbit-sw-${size}`));
      expect(m, `--orbit-sw-${size} should be calc(stroke * 100 / size)`).not.toBeNull();
      expect(Number(m?.[1])).toBe(px('--orbit-stroke'));
      expect(Number(m?.[2])).toBe(px(`--orbit-${size}`));
    },
  );
});
