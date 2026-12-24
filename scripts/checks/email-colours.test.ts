// Email clients cannot read CSS variables, so the invite email copies the light theme's colours
// (supabase/functions/_shared/invite_email.ts). This keeps the copy in step with tokens.css.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const css = read('src/styles/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
const email = read('supabase/functions/_shared/invite_email.ts');

function lightToken(name: string): string {
  const start = css.indexOf("[data-theme='light'] {");
  const body = css.slice(start, css.indexOf('}', start));
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(body);
  if (!m?.[1]) throw new Error(`--${name} not found in the light theme`);
  return m[1].trim().toLowerCase();
}

const emailColours = Object.fromEntries(
  [...(/const COLOURS = \{([\s\S]*?)\};/.exec(email)?.[1] ?? '').matchAll(/(\w+):\s*'([^']+)'/g)].map((m) => [
    m[1] ?? '',
    (m[2] ?? '').toLowerCase(),
  ]),
);

describe('invite email colours', () => {
  it.each([
    ['bg', 'color-bg'],
    ['surface', 'color-surface'],
    ['ink', 'color-ink'],
    ['muted', 'color-muted'],
    ['accent', 'color-accent'],
    ['onAccent', 'color-on-accent'],
    ['rule', 'color-rule'],
  ])('%s matches --%s', (key, token) => {
    expect(emailColours[key]).toBe(lightToken(token));
  });

  it('uses no other colour', () => {
    expect(Object.keys(emailColours).sort()).toEqual([
      'accent',
      'bg',
      'ink',
      'muted',
      'onAccent',
      'rule',
      'surface',
    ]);
  });
});

describe('sign-in email colours (supabase/templates)', () => {
  const allowed = new Set(
    [
      'color-bg',
      'color-surface',
      'color-ink',
      'color-muted',
      'color-accent',
      'color-on-accent',
      'color-rule',
    ].map(lightToken),
  );
  it.each(['magic_link', 'confirmation', 'invite'])('%s uses only the light theme’s colours', (kind) => {
    const html = read(`supabase/templates/${kind}.html`);
    const colours = [...html.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0].toLowerCase());
    expect(colours.length).toBeGreaterThan(0);
    for (const colour of colours) expect(allowed).toContain(colour);
  });
});
