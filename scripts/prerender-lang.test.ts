// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { drawJoin } from './prerender';

// join.html is shown only to English devices (src/app/theme-boot.js), so it must be drawn in
// English whatever language the machine building it is set to: Node's own `navigator` follows LANG.
const SPANISH_MACHINE = { LANG: 'es_ES.UTF-8', LC_ALL: 'es_ES.UTF-8', LANGUAGE: 'es' };

describe('sign-in drawn at build', () => {
  it('is in English on a machine set to Spanish', { timeout: 120_000 }, async () => {
    // The machine really does say Spanish to Node, or this would prove nothing.
    const said = execFileSync(process.execPath, ['-e', 'process.stdout.write(navigator.language)'], {
      encoding: 'utf8',
      env: { ...process.env, ...SPANISH_MACHINE },
    });
    expect(said).toBe('es-ES');

    const { markup, notice } = await drawJoin(process.cwd(), SPANISH_MACHINE);
    expect(markup).toContain('>Welcome</h1>');
    expect(markup).toContain('Send me a code');
    expect(markup).not.toContain('Te damos la bienvenida');
    expect(notice).toContain('Sign-in didn’t finish loading.');
    expect(notice).toContain('Try again');
  });
});
