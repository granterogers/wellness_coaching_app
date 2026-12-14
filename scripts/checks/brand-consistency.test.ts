// Ties everything that must hold literal colours (favicon, manifest, theme-color) and every claim in
// docs/design-direction.md back to src/styles/tokens.css, and checks what the contrast suite does
// not: orbit marks against every surface, and that no two practice tints look alike.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const css = read('src/styles/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`${selector} not found`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) {
      return Object.fromEntries(
        [...css.slice(open + 1, i).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [
          m[1] ?? '',
          (m[2] ?? '').trim().toLowerCase(),
        ]),
      );
    }
  }
  throw new Error(`${selector} not closed`);
}

const light = block("[data-theme='light'] {");
const dark = { ...light, ...block("[data-theme='dark'] {") };
const themes = { light, dark };

function rgb(h: string): [number, number, number] {
  return [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
}
function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const [r, g, bl] = rgb(h);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
/** OKLab (Björn Ottosson), for perceptual distance between tints. */
function oklab(h: string): [number, number, number] {
  const [r, g, b] = rgb(h);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
const distance = (a: string, b: string) => Math.hypot(...oklab(a).map((v, i) => v - (oklab(b)[i] ?? 0)));

const surfaces = ['--color-bg', '--color-bg-alt', '--color-surface', '--color-surface-raised'];
const tints = [1, 2, 3, 4, 5, 6, 7].map((n) => `--tint-${n}`);
const val = (t: Record<string, string>, k: string) => {
  const v = t[k];
  if (!v) throw new Error(`${k} missing`);
  return v;
};

describe.each(Object.entries(themes))('%s theme', (name, t) => {
  // Orbit (src/styles/app.css): an open point is a rule-strong outline, a done point is accent.
  it.each(surfaces)('orbit marks (rule-strong, accent) are at least 3:1 on %s', (bg) => {
    expect(contrast(val(t, '--color-rule-strong'), val(t, bg))).toBeGreaterThanOrEqual(3);
    expect(contrast(val(t, '--color-accent'), val(t, bg))).toBeGreaterThanOrEqual(3);
  });

  // Practice cards sit on tints: an open point is an ink outline, a done point is accent.
  it.each(tints)('practice-card points (ink, accent) are at least 3:1 on %s', (tint) => {
    expect(contrast(val(t, '--color-ink'), val(t, tint))).toBeGreaterThanOrEqual(3);
    expect(contrast(val(t, '--color-accent'), val(t, tint))).toBeGreaterThanOrEqual(3);
  });

  it('no two practice tints are closer than a noticeable difference (OKLab 0.02)', () => {
    for (const [i, a] of tints.entries()) {
      for (const b of tints.slice(i + 1)) {
        expect(distance(val(t, a), val(t, b)), `${a} vs ${b}`).toBeGreaterThanOrEqual(0.02);
      }
    }
  });

  it('ink on every tint meets the minimum the design direction states', () => {
    const claim = /Text on a tint is always `--color-ink` \(≥ ([\d.]+):1; light ≥ ([\d.]+):1\)/.exec(
      read('docs/design-direction.md'),
    );
    expect(claim, 'claim not found in docs/design-direction.md').not.toBeNull();
    const min = Math.min(...tints.map((tint) => contrast(val(t, '--color-ink'), val(t, tint))));
    expect(min).toBeGreaterThanOrEqual(Number(name === 'light' ? claim?.[2] : claim?.[1]));
  });
});

describe('colours that must be literal match the tokens', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest')) as Record<string, string>;
  const html = read('index.html').toLowerCase();
  const favicon = read('public/favicon.svg').toLowerCase();

  it('manifest background and theme colours are the light page background', () => {
    expect(manifest.background_color?.toLowerCase()).toBe(val(light, '--color-bg'));
    expect(manifest.theme_color?.toLowerCase()).toBe(val(light, '--color-bg'));
  });

  it('theme-color meta tags follow the page background in each scheme', () => {
    expect(html).toContain(
      `<meta name="theme-color" content="${val(light, '--color-bg')}" media="(prefers-color-scheme: light)" />`,
    );
    expect(html).toContain(
      `<meta name="theme-color" content="${val(dark, '--color-bg')}" media="(prefers-color-scheme: dark)" />`,
    );
  });

  it('the favicon uses the accent of each scheme', () => {
    expect(favicon).toContain(`:root{color:${val(light, '--color-accent')}}`);
    expect(favicon).toContain(
      `@media (prefers-color-scheme:dark){:root{color:${val(dark, '--color-accent')}}}`,
    );
  });
});
