// Brief §14 "dark mode craft": every token pair at least 4.5:1 for text and 3:1 for UI, tested.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`${selector} not found in tokens.css`);
  let depth = 0;
  let open = -1;
  for (let i = start; i < css.length; i++) {
    if (css[i] === '{') {
      depth++;
      if (open < 0) open = i;
    } else if (css[i] === '}' && --depth === 0) {
      const body = css.slice(open + 1, i);
      return Object.fromEntries(
        [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]),
      );
    }
  }
  throw new Error(`${selector} block not closed`);
}

const light = block("[data-theme='light'] {");
const darkAttr = block("[data-theme='dark'] {");
const darkMedia = block(":root:not([data-theme='light'])");
const themes = { light, dark: { ...light, ...darkAttr } };

function hex(theme: Record<string, string>, token: string): string {
  const v = theme[token];
  if (!v || !/^#[0-9a-f]{6}$/i.test(v))
    throw new Error(`${token} is not a 6-digit hex colour: ${v ?? 'missing'}`);
  return v;
}

function luminance(h: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const surfaces = ['--color-bg', '--color-bg-alt', '--color-surface', '--color-surface-raised'];
const tints = [1, 2, 3, 4, 5, 6, 7].map((n) => `--tint-${n}`);
const TEXT: [string, string][] = [
  ...surfaces.flatMap((s): [string, string][] => [
    ['--color-ink', s],
    ['--color-muted', s],
    ['--color-accent', s],
  ]),
  ['--color-on-accent', '--color-accent'],
  ['--color-on-accent', '--color-accent-fill'],
  ['--color-on-warm', '--color-warm'],
  ['--color-night-ink', '--color-night'],
  ['--color-night-muted', '--color-night'],
  ['--color-snackbar-ink', '--color-snackbar'],
  ...tints.map((t): [string, string] => ['--color-ink', t]),
];
const UI: [string, string][] = surfaces.flatMap((s): [string, string][] => [
  ['--color-rule-strong', s],
  ['--color-focus', s],
]);

describe.each(Object.entries(themes))('%s theme', (_name, theme) => {
  it.each(TEXT)('text %s on %s is at least 4.5:1', (fg, bg) => {
    expect(contrast(hex(theme, fg), hex(theme, bg))).toBeGreaterThanOrEqual(4.5);
  });
  it.each(UI)('UI %s on %s is at least 3:1', (fg, bg) => {
    expect(contrast(hex(theme, fg), hex(theme, bg))).toBeGreaterThanOrEqual(3);
  });
  it('is never pure black or pure white', () => {
    for (const [k, v] of Object.entries(theme))
      if (k.startsWith('--color-') || k.startsWith('--tint-'))
        expect(v.toLowerCase(), k).not.toMatch(/^#(000000|ffffff)$/);
  });
});

describe('theme blocks', () => {
  it('the dark media query and data-theme="dark" define identical tokens', () => {
    expect(darkMedia).toEqual(darkAttr);
  });
  it('dark overrides every light colour token', () => {
    const colours = Object.keys(light).filter((k) => k.startsWith('--color-') || k.startsWith('--tint-'));
    for (const k of colours) expect(darkAttr, k).toHaveProperty(k);
  });
  it('the contrast helper matches WCAG reference values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });
});
