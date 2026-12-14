import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { report, walk } from './lib.ts';

/** Files allowed to hold raw colours and pixel values. */
export const TOKEN_FILES = new Set(['src/styles/tokens.css']);

const HEX = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const PX = /(?<![\w.-])-?\d*\.?\d+px\b/g;
const RGB = /\b(?:rgba?|hsla?|hwb|lab|lch|oklch|oklab|color)\(\s*[\d.a-z-]/g;

export function findRawTokens(file: string, source: string): string[] {
  if (TOKEN_FILES.has(file)) return [];
  // Strip comments so documentation can mention values.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const problems: string[] = [];
  code.split('\n').forEach((line, i) => {
    for (const re of [HEX, PX, RGB]) {
      for (const m of line.matchAll(re)) problems.push(`${file}:${i + 1} raw value "${m[0]}"`);
    }
  });
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const problems = walk(join(root, 'src'))
    .filter((f) => /\.(ts|tsx|css)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .flatMap((f) => findRawTokens(`src/${f}`, readFileSync(join(root, 'src', f), 'utf8')));
  report('no raw hex/px outside tokens.css', problems);
}
