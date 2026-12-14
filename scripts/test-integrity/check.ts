/**
 * test-integrity: fails a change that weakens the test suite (brief §19.7).
 *
 * Compares BASE_SHA and HEAD_SHA using git only (no second checkout):
 *  1. protected integrity files unchanged (unless they are new);
 *  2. no focused/skipped/expected-fail markers in test files;
 *  3. retries stay at 0 and configs read them from quality/thresholds.json;
 *  4. thresholds never loosen and keys are never removed;
 *  5. test counts never drop, per layer;
 *  6. existing tests losing lines, or baselines changing, need a docs/TEST_CHANGES.md entry
 *     naming the file (baselines also need the `update-baselines` label);
 *  7. on a release, nothing may be quarantined.
 *
 * This file is protected: changing it needs the coach (see docs/TESTING.md).
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PROTECTED = ['.github/workflows/test-integrity.yml', 'scripts/test-integrity/'];
export const TEST_CHANGES = 'docs/TEST_CHANGES.md';
export const BASELINES = 'e2e/__baselines__/';

export function isTestFile(path: string): boolean {
  return (
    /\.(test|spec)\.(ts|tsx|js|mjs)$/.test(path) ||
    /^supabase\/tests\/.*\.sql$/.test(path) ||
    /^supabase\/functions\/.*_test\.ts$/.test(path) ||
    /^load\/.*\.(js|ts)$/.test(path)
  );
}

const MARKERS: [RegExp, string][] = [
  [
    /\b(?:describe|it|test|bench)\s*\.\s*(?:only|skip|fixme|todo|fail)\s*\(/,
    'focused/skipped/expected-fail test',
  ],
  [/\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(/, 'focused/skipped test'],
  [/\btest\s*\.\s*describe\s*\.\s*(?:only|skip|fixme)\s*\(/, 'focused/skipped describe'],
  [/\bDeno\.test\s*\(\s*\{[^}]*\b(?:ignore|only)\s*:\s*true/s, 'ignored/focused Deno test'],
  [/\b(?:ignore|only)\s*:\s*true/, 'ignored/focused test option'],
  [/\bselect\s+(?:skip|todo_start|todo)\s*\(/i, 'skipped/todo pgTAP test'],
  [/\bretries\s*:\s*[1-9]/, 'retries'],
  [/\bretry\s*:\s*[1-9]/, 'retries'],
];

export function findMarkers(path: string, source: string): string[] {
  const problems: string[] = [];
  for (const [re, label] of MARKERS) {
    if (re.test(source)) problems.push(`${path}: ${label} (${re.source})`);
  }
  return problems;
}

export function countTests(path: string, source: string): { layer: string; count: number } {
  if (path.startsWith('supabase/tests/')) {
    const plans = [...source.matchAll(/\bplan\s*\(\s*(\d+)\s*\)/gi)].map((m) => Number(m[1]));
    return { layer: 'pgtap', count: plans.reduce((a, b) => a + b, 0) };
  }
  if (path.startsWith('supabase/functions/')) {
    return { layer: 'deno', count: (source.match(/\bDeno\.test\s*\(/g) ?? []).length };
  }
  if (path.startsWith('load/')) return { layer: 'load', count: source.includes('export default') ? 1 : 0 };
  const layer = path.startsWith('e2e/') ? 'e2e' : 'unit';
  return { layer, count: (source.match(/(?<![.\w])(?:it|test)\s*\(/g) ?? []).length };
}

export function sumCounts(files: Record<string, string>): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const [path, src] of Object.entries(files)) {
    if (!isTestFile(path)) continue;
    const { layer, count } = countTests(path, src);
    totals[layer] = (totals[layer] ?? 0) + count;
  }
  return totals;
}

type Json = number | string | boolean | null | Json[] | { [k: string]: Json };

/** Lower is stricter for "max*" keys and the listed limits; higher is stricter otherwise. */
export function lowerIsStricter(key: string): boolean {
  return /^max/i.test(key) || ['p95Ms', 'clientInitialJsGzipKb', 'playwright', 'vitest'].includes(key);
}

export function compareThresholds(base: Json, head: Json, path = ''): string[] {
  if (typeof base === 'number') {
    if (typeof head !== 'number') return [`${path} changed type`];
    const key = path.split('.').pop() ?? '';
    const looser = lowerIsStricter(key) ? head > base : head < base;
    return looser ? [`${path} loosened from ${base} to ${head}`] : [];
  }
  if (base && typeof base === 'object' && !Array.isArray(base)) {
    if (!head || typeof head !== 'object' || Array.isArray(head)) return [`${path} changed type`];
    return Object.entries(base).flatMap(([k, v]) =>
      k.startsWith('$')
        ? []
        : k in head
          ? compareThresholds(v, head[k] as Json, path ? `${path}.${k}` : k)
          : [`${path ? `${path}.` : ''}${k} removed`],
    );
  }
  return base === head ? [] : [`${path} changed from ${JSON.stringify(base)} to ${JSON.stringify(head)}`];
}

export interface Change {
  status: string; // A, M, D, R
  path: string;
  oldPath?: string;
  deletions: number;
}

export interface Input {
  changes: Change[];
  baseFiles: Record<string, string>; // test files + thresholds at base
  headFiles: Record<string, string>; // test files + thresholds + configs at head
  testChangesDiff: string; // added lines of docs/TEST_CHANGES.md in this change
  labels: string[];
  isRelease: boolean;
}

export function checkIntegrity(input: Input): string[] {
  const problems: string[] = [];
  const { changes, baseFiles, headFiles, testChangesDiff, labels } = input;
  const mentioned = (p: string) => testChangesDiff.includes(p);

  // 1. Protected files.
  for (const c of changes) {
    const isProtected = PROTECTED.some((p) => c.path.startsWith(p) || (c.oldPath ?? '').startsWith(p));
    if (isProtected && c.status !== 'A' && !(labels.includes('integrity-change') && mentioned(c.path))) {
      problems.push(`${c.path}: protected integrity file changed (needs the coach; see docs/TESTING.md)`);
    }
  }

  // 2. Markers in head test files.
  for (const [path, src] of Object.entries(headFiles)) {
    if (isTestFile(path)) problems.push(...findMarkers(path, src));
  }

  // 3. Retries wiring.
  const pw = headFiles['playwright.config.ts'];
  if (
    pw !== undefined &&
    (!pw.includes('retries: thresholds.retries.playwright') || /retries\s*:\s*\d/.test(pw))
  ) {
    problems.push('playwright.config.ts: retries must come from quality/thresholds.json');
  }
  const vt = headFiles['vitest.config.ts'];
  if (vt !== undefined && (!vt.includes('retry: thresholds.retries.vitest') || /retry\s*:\s*\d/.test(vt))) {
    problems.push('vitest.config.ts: retry must come from quality/thresholds.json');
  }

  // 4. Thresholds.
  const baseT = baseFiles['quality/thresholds.json'];
  const headT = headFiles['quality/thresholds.json'];
  if (baseT !== undefined) {
    if (headT === undefined) problems.push('quality/thresholds.json deleted');
    else problems.push(...compareThresholds(JSON.parse(baseT) as Json, JSON.parse(headT) as Json));
  }
  if (headT !== undefined) {
    const r = (JSON.parse(headT) as { retries?: Record<string, number> }).retries ?? {};
    for (const [k, v] of Object.entries(r)) if (v !== 0) problems.push(`retries.${k} must be 0`);
  }

  // 5. Counts.
  const before = sumCounts(baseFiles);
  const after = sumCounts(headFiles);
  for (const [layer, n] of Object.entries(before)) {
    if ((after[layer] ?? 0) < n)
      problems.push(`${layer} test count dropped from ${n} to ${after[layer] ?? 0}`);
  }

  // 6. Modified/deleted tests and baselines.
  for (const c of changes) {
    if (c.path.startsWith(BASELINES) && c.status !== 'A') {
      if (!labels.includes('update-baselines'))
        problems.push(`${c.path}: baseline changed without the update-baselines label`);
      if (!mentioned(c.path)) problems.push(`${c.path}: baseline changed without a ${TEST_CHANGES} entry`);
    } else if (isTestFile(c.oldPath ?? c.path) && c.status !== 'A' && (c.status === 'D' || c.deletions > 0)) {
      if (!mentioned(c.oldPath ?? c.path))
        problems.push(`${c.path}: existing test changed without a ${TEST_CHANGES} entry`);
    }
  }

  // 7. Quarantine blocks releases.
  const tc = headFiles[TEST_CHANGES] ?? '';
  if (input.isRelease && /^- QUARANTINED:/m.test(tc))
    problems.push('a test is quarantined: releases are blocked');

  return problems;
}

// ---------------------------------------------------------------------------------------------

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function filesAt(sha: string, wanted: (p: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of git('ls-tree', '-r', '--name-only', sha).split('\n').filter(Boolean)) {
    if (wanted(p)) out[p] = git('show', `${sha}:${p}`);
  }
  return out;
}

function main(): void {
  const base = process.env.BASE_SHA ?? git('merge-base', 'origin/main', 'HEAD').trim();
  const head = process.env.HEAD_SHA ?? 'HEAD';
  const range = `${base}...${head}`;

  const numstat = new Map<string, number>();
  for (const line of git('diff', '--numstat', '-M', range).split('\n').filter(Boolean)) {
    const [, del, ...rest] = line.split('\t');
    numstat.set(rest.join('\t').replace(/.*=> /, '').replace(/[{}]/g, ''), del === '-' ? 1 : Number(del));
  }
  const changes: Change[] = git('diff', '--name-status', '-M', range)
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [s, a, b] = line.split('\t') as [string, string, string | undefined];
      const status = s.charAt(0);
      const path = b ?? a;
      return { status, path, ...(b ? { oldPath: a } : {}), deletions: numstat.get(path) ?? 0 };
    });

  const watched = (p: string) =>
    isTestFile(p) ||
    ['quality/thresholds.json', 'playwright.config.ts', 'vitest.config.ts', TEST_CHANGES].includes(p);
  const testChangesDiff = git('diff', range, '--', TEST_CHANGES)
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .join('\n');

  const problems = checkIntegrity({
    changes,
    baseFiles: filesAt(base, watched),
    headFiles: filesAt(head, watched),
    testChangesDiff,
    labels: (process.env.PR_LABELS ?? '')
      .split(',')
      .map((l) => l.trim())
      .filter(Boolean),
    isRelease: process.env.IS_RELEASE === 'true',
  });

  const counts = sumCounts(filesAt(head, isTestFile));
  console.log(`test counts at ${head}: ${JSON.stringify(counts)}`);
  if (problems.length) {
    console.error(`✗ test-integrity: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log('✓ test-integrity');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
