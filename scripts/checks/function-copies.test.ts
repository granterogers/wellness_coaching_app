import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COPIES, copyOf, expected } from '../sync-function-copies';

// coach-notify's copies of the roster's flag rules stay word for word what the coach area runs.
const ROOT = join(import.meta.dirname, '../..');

describe('Edge Function copies of src/shared', () => {
  it.each(expected())('$to matches its source', ({ to, text }) => {
    expect(readFileSync(join(ROOT, to), 'utf8')).toBe(text);
  });

  it('gives each relative import its extension, and nothing else changes', () => {
    const source = "import { a } from './time';\nimport { b } from '@/x';\nconst s = './time';\n";
    expect(copyOf('src/shared/x.ts', source).split('\n').slice(2).join('\n')).toBe(
      "import { a } from './time.ts';\nimport { b } from '@/x';\nconst s = './time';\n",
    );
  });

  it('copies the flags and what they import', () => {
    expect(COPIES.map((c) => c.from)).toEqual(['src/shared/time.ts', 'src/shared/flags.ts']);
  });
});
