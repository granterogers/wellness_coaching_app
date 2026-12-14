import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { report, walk } from './lib.ts';

type Tree = { [k: string]: string | Tree };

export function flattenKeys(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return typeof v === 'string' ? [key] : flattenKeys(v, key);
  });
}

/** Keys used as `t('a.b')` / `i18nKey="a.b"` in source. Dynamic keys are not detected. */
export function usedKeys(source: string): string[] {
  const re = /\b(?:t|i18n\.t)\(\s*['"]([a-zA-Z0-9_.-]+)['"]|i18nKey=["']([a-zA-Z0-9_.-]+)["']/g;
  return [...source.matchAll(re)].map((m) => (m[1] ?? m[2]) as string);
}

export function checkParity(locales: Record<string, Tree>, sources: Record<string, string>): string[] {
  const problems: string[] = [];
  const keySets = Object.fromEntries(Object.entries(locales).map(([l, t]) => [l, new Set(flattenKeys(t))]));
  const all = new Set(Object.values(keySets).flatMap((s) => [...s]));
  for (const key of [...all].sort()) {
    for (const [locale, keys] of Object.entries(keySets)) {
      if (!keys.has(key)) problems.push(`"${key}" missing in ${locale}`);
    }
  }
  // i18next plurals: t('days', { count }) resolves to days_one / days_other (and _zero, _many…).
  const known = (key: string) =>
    all.has(key) ||
    [...all].some((k) => k.startsWith(`${key}_`) && /_(zero|one|two|few|many|other)$/.test(k));
  for (const [file, src] of Object.entries(sources)) {
    for (const key of usedKeys(src)) {
      if (!known(key)) problems.push(`${file} uses unknown key "${key}"`);
    }
  }
  for (const [locale, tree] of Object.entries(locales)) {
    for (const key of flattenKeys(tree)) {
      const value = key
        .split('.')
        .reduce<string | Tree | undefined>(
          (node, part) => (typeof node === 'object' ? node[part] : undefined),
          tree,
        );
      if (typeof value === 'string' && value.trim() === '') problems.push(`"${key}" is empty in ${locale}`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const dir = join(root, 'src/i18n/locales');
  const locales = {
    en: JSON.parse(readFileSync(join(dir, 'en.json'), 'utf8')) as Tree,
    es: JSON.parse(readFileSync(join(dir, 'es.json'), 'utf8')) as Tree,
  };
  const sources = Object.fromEntries(
    walk(join(root, 'src'))
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'))
      .map((f) => [`src/${f}`, readFileSync(join(root, 'src', f), 'utf8')]),
  );
  report('i18n key parity', checkParity(locales, sources));
}
