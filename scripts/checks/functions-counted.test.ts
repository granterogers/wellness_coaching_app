import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The coach's usage panel counts every Edge Function call and every email sent
// (supabase/functions/_shared/usage.ts), so a new function or sender that forgets to count fails
// here. push-selftest is a local-only test function (404 on hosted projects).
const FUNCTIONS = join(import.meta.dirname, '../../supabase/functions');
const NOT_COUNTED = new Set(['push-selftest']);
const MIGRATIONS = join(import.meta.dirname, '../../supabase/migrations');

const functions = readdirSync(FUNCTIONS, { withFileTypes: true })
  .filter(
    (d) => d.isDirectory() && !d.name.startsWith('_') && existsSync(join(FUNCTIONS, d.name, 'index.ts')),
  )
  .map((d) => d.name)
  .filter((name) => !NOT_COUNTED.has(name));

describe('every Edge Function is counted for the usage panel', () => {
  it('finds the functions', () => {
    expect(functions.length).toBeGreaterThanOrEqual(4);
  });

  it.each(functions)('%s serves through counted() under its own name', (name) => {
    const source = readFileSync(join(FUNCTIONS, name, 'index.ts'), 'utf8');
    expect(source).toMatch(new RegExp(`Deno\\.serve\\(\\s*counted\\('${name}',`));
  });

  it.each(functions)('%s counts any email it sends', (name) => {
    const source = readFileSync(join(FUNCTIONS, name, 'index.ts'), 'utf8');
    for (const sender of source.matchAll(/makeResendSender\(/g)) {
      const before = source.slice(0, sender.index);
      expect(before.endsWith('countingSent(') || /countingSent\('[a-z-]+', countUsage, $/.test(before)).toBe(
        true,
      );
    }
  });

  it.each(functions)('%s is on the list the database accepts', (name) => {
    const sql = readdirSync(MIGRATIONS)
      .map((f) => readFileSync(join(MIGRATIONS, f), 'utf8'))
      .join('\n');
    expect(sql).toContain(`('function', '${name}')`);
  });
});
