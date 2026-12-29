/**
 * coach-notify works out the roster's attention flags for the coach's daily summary with the very
 * rules the coach area uses (src/shared/flags.ts). Deno can't import from src/ (the function is
 * deployed on its own, and src/ imports carry no extension), so the files are copied here, word for
 * word but for their imports. `pnpm exec tsx scripts/sync-function-copies.ts` writes them;
 * scripts/checks/function-copies.test.ts fails while a copy differs from its source.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

export const COPIES = [
  { from: 'src/shared/time.ts', to: 'supabase/functions/_shared/roster/time.ts' },
  { from: 'src/shared/flags.ts', to: 'supabase/functions/_shared/roster/flags.ts' },
] as const;

/** The Deno copy of a source file: a header saying where it comes from, imports with `.ts`. */
export function copyOf(from: string, source: string): string {
  const header =
    `// Copied from ${from} by scripts/sync-function-copies.ts: change that file, then run the script.\n` +
    '// A unit test (scripts/checks/function-copies.test.ts) fails while the two differ.\n';
  return header + source.replace(/from '\.\/([\w-]+)';/g, "from './$1.ts';");
}

export function expected(): { to: string; text: string }[] {
  return COPIES.map(({ from, to }) => ({ to, text: copyOf(from, readFileSync(join(ROOT, from), 'utf8')) }));
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  for (const { to, text } of expected()) writeFileSync(join(ROOT, to), text);
}
