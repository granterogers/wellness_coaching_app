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

// Depth & glow (DECISIONS 2026-12-23): translucent surfaces and the ambient light. Text on glass is
// checked composited over every backdrop the glass can sit on (the page, its alternate band, cards,
// practice tints, the accent fill of a button scrolled beneath, and the page under the ambient
// glows at full strength where both overlap); text on the page is checked under the glows too.
function rgba(theme: Record<string, string>, token: string): [number, number, number, number] {
  const v = theme[token];
  if (!v || !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v))
    throw new Error(`${token} is not a 6- or 8-digit hex colour: ${v ?? 'missing'}`);
  const n = (i: number) => parseInt(v.slice(i, i + 2), 16);
  return [n(1), n(3), n(5), v.length === 9 ? n(7) / 255 : 1];
}

/** `top` (with its alpha) laid over the opaque `bottom`, as a 6-digit hex colour. */
export function over(top: [number, number, number, number], bottom: string): string {
  const b = [1, 3, 5].map((i) => parseInt(bottom.slice(i, i + 2), 16));
  return `#${[0, 1, 2]
    .map((i) =>
      Math.round(top[3] * (top[i] ?? 0) + (1 - top[3]) * (b[i] ?? 0))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

describe.each(Object.entries(themes))('%s theme: depth & glow', (_name, theme) => {
  const page = hex(theme, '--color-bg');
  const glowing = over(rgba(theme, '--color-glow-2'), over(rgba(theme, '--color-glow-1'), page));
  const backdrops: [string, string][] = [
    ...surfaces.map((s): [string, string] => [s, hex(theme, s)]),
    ['page under both glows', glowing],
    ['--color-accent-fill', hex(theme, '--color-accent-fill')],
    ...tints.map((t): [string, string] => [t, hex(theme, t)]),
  ];

  it.each(['--color-ink', '--color-muted', '--color-accent'])(
    'text %s on the page under both ambient glows is at least 4.5:1',
    (fg) => {
      expect(contrast(hex(theme, fg), glowing)).toBeGreaterThanOrEqual(4.5);
    },
  );
  it.each(['--color-rule-strong', '--color-focus'])(
    'UI %s on the page under both ambient glows is at least 3:1',
    (fg) => {
      expect(contrast(hex(theme, fg), glowing)).toBeGreaterThanOrEqual(3);
    },
  );
  describe.each(['--color-glass', '--color-glass-strong'])('on %s', (glass) => {
    it.each(
      ['--color-ink', '--color-muted', '--color-accent'].flatMap((fg) =>
        backdrops.map(([name, colour]): [string, string, string] => [fg, name, colour]),
      ),
    )('text %s over %s is at least 4.5:1', (fg, _backdrop, colour) => {
      expect(contrast(hex(theme, fg), over(rgba(theme, glass), colour))).toBeGreaterThanOrEqual(4.5);
    });
    it.each(backdrops)('UI --color-focus over %s is at least 3:1', (_backdrop, colour) => {
      expect(contrast(hex(theme, '--color-focus'), over(rgba(theme, glass), colour))).toBeGreaterThanOrEqual(
        3,
      );
    });
  });
  it.each([...backdrops, ['--color-warm', hex(theme, '--color-warm')] as [string, string]])(
    'snackbar text on its glass over %s is at least 4.5:1',
    (_backdrop, colour) => {
      expect(
        contrast(hex(theme, '--color-snackbar-ink'), over(rgba(theme, '--color-glass-snackbar'), colour)),
      ).toBeGreaterThanOrEqual(4.5);
    },
  );
  it.each(tints)('ink on %s keeps 4.5:1 under a done practice’s warm light and the card sheen', (tint) => {
    const sheen = rgba(theme, '--color-sheen');
    const lit = over(rgba(theme, '--color-done-glow'), hex(theme, tint));
    expect(contrast(hex(theme, '--color-ink'), lit)).toBeGreaterThanOrEqual(4.5);
    // The sheen on a card's top edge (app.css .practice::before): at most 8%.
    expect(
      contrast(hex(theme, '--color-ink'), over([sheen[0], sheen[1], sheen[2], 0.08], lit)),
    ).toBeGreaterThanOrEqual(4.5);
  });
  it('text on the primary button keeps 4.5:1 under its sheen (at most 10%)', () => {
    const sheen = rgba(theme, '--color-sheen');
    const top = over([sheen[0], sheen[1], sheen[2], 0.1], hex(theme, '--color-accent-fill'));
    expect(contrast(hex(theme, '--color-on-accent'), top)).toBeGreaterThanOrEqual(4.5);
  });
  // Today's light (app.css .today-orbit::before): a radial gradient centred on the ring, as wide as
  // --glow-orbit-max rings at most, transparent from --glow-orbit-stop, breathing up to
  // --breath-scale. The nearest text is the points line, --space-3 below the ring. At that distance
  // the light is nearly gone, and text there keeps 4.5:1 with both ambient glows under it too.
  it.each(['--color-ink', '--color-muted', '--color-accent'])(
    'text %s at the points line, under Today’s light and the ambient glows, is at least 4.5:1',
    (fg) => {
      const num = (token: string) => parseFloat(theme[token] ?? 'NaN');
      const ring = num('--orbit-day');
      const reach =
        ((ring * num('--glow-orbit-max')) / 2) * (num('--glow-orbit-stop') / 100) * num('--breath-scale');
      const nearest = ring / 2 + num('--space-3');
      const strength = Math.max(0, 1 - nearest / reach);
      expect(strength).toBeLessThan(0.1);
      const [r, g, b, a] = rgba(theme, '--glow-orbit');
      const lit = over([r, g, b, a * strength], glowing);
      expect(contrast(hex(theme, fg), lit)).toBeGreaterThanOrEqual(4.5);
    },
  );
  // The well a segmented control sits in on a card (Me): readable, outlined, and set apart from
  // the card it sits on in both themes.
  it.each(['--color-ink', '--color-muted', '--color-accent'])(
    'text %s on --color-well is at least 4.5:1',
    (fg) => {
      expect(contrast(hex(theme, fg), hex(theme, '--color-well'))).toBeGreaterThanOrEqual(4.5);
    },
  );
  it('--color-rule-strong and --color-focus on --color-well are at least 3:1', () => {
    for (const fg of ['--color-rule-strong', '--color-focus'])
      expect(contrast(hex(theme, fg), hex(theme, '--color-well')), fg).toBeGreaterThanOrEqual(3);
  });
  it('--color-well differs from the card surface it sits on', () => {
    expect(hex(theme, '--color-well')).not.toBe(hex(theme, '--color-surface'));
  });
  it('glass and glow tokens are translucent and the dark theme defines its own', () => {
    for (const t of [
      '--color-glass',
      '--color-glass-strong',
      '--color-glow-1',
      '--color-glow-2',
      '--glow-orbit',
    ]) {
      const a = rgba(theme, t)[3];
      expect(a, t).toBeGreaterThan(0);
      expect(a, t).toBeLessThan(1);
      expect(darkAttr, t).toHaveProperty(t);
    }
  });
});
