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

/**
 * `coach.*` strings load only with the coach chunk, so anywhere else they would show as raw keys.
 * Like `usedKeys`, it sees literal keys only, not template literals.
 */
export function coachKeysOutsideCoach(sources: Record<string, string>): string[] {
  return Object.entries(sources).flatMap(([file, src]) =>
    file.startsWith('src/coach/')
      ? []
      : usedKeys(src)
          .filter((key) => key.startsWith('coach.'))
          .map((key) => `${file} uses "${key}", which loads only with the coach area`),
  );
}

/** Strings that load with a lazy chunk (`prefix.*`), used outside the folder that loads them. */
export function lazyKeysOutside(sources: Record<string, string>, prefix: string, dir: string): string[] {
  return Object.entries(sources).flatMap(([file, src]) =>
    file.startsWith(dir)
      ? []
      : usedKeys(src)
          .filter((key) => key.startsWith(`${prefix}.`))
          .map((key) => `${file} uses "${key}", which loads only with ${dir}`),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  // The coach's strings live with the coach chunk (src/coach/i18n.ts adds them under `coach`).
  const read = (locale: string): Tree => {
    const app = JSON.parse(readFileSync(join(root, 'src/i18n/locales', `${locale}.json`), 'utf8')) as Tree;
    const coach = JSON.parse(readFileSync(join(root, 'src/coach/locales', `${locale}.json`), 'utf8')) as Tree;
    if ('coach' in app)
      misplaced.push(`src/i18n/locales/${locale}.json has coach strings: they go in src/coach/locales`);
    // The calendar feed's strings load with its section (src/client/calendar/i18n.ts).
    const calendar = JSON.parse(
      readFileSync(join(root, 'src/client/calendar/locales', `${locale}.json`), 'utf8'),
    ) as Tree;
    if ('calendar' in app)
      misplaced.push(
        `src/i18n/locales/${locale}.json has calendar strings: they go in src/client/calendar/locales`,
      );
    // The Messages screen's strings load with it (src/client/messages/i18n.ts).
    const messages = JSON.parse(
      readFileSync(join(root, 'src/client/messages/locales', `${locale}.json`), 'utf8'),
    ) as Tree;
    if ('messages' in app)
      misplaced.push(
        `src/i18n/locales/${locale}.json has messages strings: they go in src/client/messages/locales`,
      );
    // The Progress tab's strings load with its screen (src/client/progress/i18n.ts).
    const progress = JSON.parse(
      readFileSync(join(root, 'src/client/progress/locales', `${locale}.json`), 'utf8'),
    ) as Tree;
    if ('progress' in app)
      misplaced.push(
        `src/i18n/locales/${locale}.json has progress strings: they go in src/client/progress/locales`,
      );
    return { ...app, coach, calendar, messages, progress };
  };
  const misplaced: string[] = [];
  const locales = { en: read('en'), es: read('es') };
  const sources = Object.fromEntries(
    walk(join(root, 'src'))
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'))
      .map((f) => [`src/${f}`, readFileSync(join(root, 'src', f), 'utf8')]),
  );
  report('i18n key parity', [
    ...misplaced,
    ...checkParity(locales, sources),
    ...coachKeysOutsideCoach(sources),
    ...lazyKeysOutside(sources, 'calendar', 'src/client/calendar/'),
    ...lazyKeysOutside(sources, 'messages', 'src/client/messages/'),
    // Progress.tsx imports them itself, so the screen and its folder may use them.
    ...lazyKeysOutside(
      Object.fromEntries(Object.entries(sources).filter(([f]) => f !== 'src/client/Progress.tsx')),
      'progress',
      'src/client/progress/',
    ),
  ]);
}
