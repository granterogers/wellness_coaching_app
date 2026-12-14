/**
 * test-integrity: fails a change that weakens the test suite (brief §19.7).
 *
 * Compares the merge-base of BASE_SHA/HEAD_SHA with HEAD_SHA using git only:
 *  1. protected integrity files unchanged (unless new), unless the coach applied `integrity-change`;
 *  2. no focused/skipped/conditional/expected-fail markers in test files;
 *  3. retries stay at 0, configs read them from quality/thresholds.json, no retry/selection flags
 *     in package.json or workflows;
 *  4. thresholds never loosen and keys are never removed;
 *  5. test counts never drop, per layer;
 *  6. existing tests losing lines, deleted or renamed tests, test-runner config changes, and
 *     baseline changes need a docs/TEST_CHANGES.md entry naming the file (baselines also need the
 *     coach-applied `update-baselines` label);
 *  7. ci-gate keeps every job it needed before, including `integrity`;
 *  8. on a release, nothing may be quarantined.
 *
 * "Coach-applied" labels are verified through the GitHub API: the latest `labeled` event must come
 * from the repository owner, not via the Claude GitHub App, and be newer than the PR's latest push
 * (a label covers only the commits the coach saw).
 *  9. only ci.yml and integrity-gate.yml may define jobs named ci-gate* / test-integrity*.
 *
 * This file is protected: in PRs the trusted workflow runs the BASE commit's copy, and changing it
 * needs the coach (see docs/TESTING.md).
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PROTECTED = [
  '.github/workflows/test-integrity.yml',
  '.github/workflows/integrity-gate.yml',
  'scripts/test-integrity/',
  '.claude/hooks/',
  '.claude/settings.json',
  'scripts/merge-when-green.sh',
];
export const TEST_CHANGES = 'docs/TEST_CHANGES.md';
export const BASELINES = 'e2e/__baselines__/';
/** Files that decide which tests run and how; any change needs an entry. */
export const RUNNER_CONFIGS = ['vitest.config.ts', 'playwright.config.ts', 'supabase/functions/deno.json'];
const CI_FILE = '.github/workflows/ci.yml';
/** Workflows allowed to define the check names the merge gate trusts. */
const GATE_WORKFLOWS = [
  CI_FILE,
  '.github/workflows/integrity-gate.yml',
  '.github/workflows/test-integrity.yml',
];
const GATE_NAME =
  /^\s*(?:-\s*)?(?:name\s*:.*\b(?:ci-gate|test-integrity)\b|['"]?(?:ci-gate|test-integrity)[\w-]*['"]?\s*:)/i;

/** Lines in a workflow that could post a check run named like the merge gate's checks. */
export function findGateNameSpoofs(path: string, source: string): string[] {
  if (GATE_WORKFLOWS.includes(path) || !path.startsWith('.github/workflows/')) return [];
  return source
    .split('\n')
    .filter((line) => GATE_NAME.test(line) && !line.trimStart().startsWith('#'))
    .map(
      (line) =>
        `${path}: only ci.yml / integrity-gate.yml may name a job ci-gate or test-integrity ("${line.trim()}")`,
    );
}

export function isTestFile(path: string): boolean {
  return (
    /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(path) ||
    /^supabase\/tests\/.*\.sql$/.test(path) ||
    /^supabase\/functions\/.*_test\.ts$/.test(path) ||
    /^load\/.*\.(js|ts)$/.test(path)
  );
}

const MARKERS: [RegExp, string][] = [
  [
    /\b(?:describe|it|test|bench|suite)(?:\s*\.\s*\w+)*\s*\.\s*(?:only|skip|skipIf|runIf|fixme|todo|fail|fails)\b/,
    'focused/skipped/conditional/expected-fail test',
  ],
  [/\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(/, 'focused/skipped test'],
  [/\b(?:ignore|only|skip|fails|todo|fixme)\s*:\s*(?:true|!0|1)\b/, 'skip/focus option'],
  [/\.\s*skip\s*\(\s*\)/, 'runtime skip'],
  [/\bselect\s+(?:skip|todo_start|todo)\s*\(/i, 'skipped/todo pgTAP test'],
  [/\bretries\s*:\s*[1-9]/, 'retries'],
  [/\bretry\s*:\s*[1-9]/, 'retries'],
];

export function findMarkers(path: string, source: string): string[] {
  return MARKERS.filter(([re]) => re.test(source)).map(([re, label]) => `${path}: ${label} (${re.source})`);
}

/** Retry and test-selection flags that must never appear in scripts or workflows. */
const FORBIDDEN_FLAGS =
  /--(?:retries|retry|repeat-each|pass-with-no-tests|passWithNoTests|last-failed|only-changed|changed|grep-invert|bail|ignore-snapshots|update-snapshots|allow-only)\b/;

export function findForbiddenFlags(path: string, source: string): string[] {
  return source
    .split('\n')
    .filter((line) => FORBIDDEN_FLAGS.test(line) && !line.trimStart().startsWith('#'))
    .map((line) => `${path}: forbidden test flag in "${line.trim()}"`);
}

export function countTests(path: string, source: string): { layer: string; count: number } {
  if (path.startsWith('supabase/tests/')) {
    const plans = [...source.matchAll(/\bplan\s*\(\s*(\d+)\s*\)/gi)].map((m) => Number(m[1]));
    return { layer: 'pgtap', count: plans.reduce((a, b) => a + b, 0) };
  }
  if (path.startsWith('supabase/functions/')) {
    return {
      layer: 'deno',
      count: (source.match(/\bDeno\.test\s*\(/g) ?? []).length,
    };
  }
  if (path.startsWith('load/')) return { layer: 'load', count: source.includes('export default') ? 1 : 0 };
  const layer = path.startsWith('e2e/') ? 'e2e' : 'unit';
  return {
    layer,
    count: (source.match(/(?<![.\w])(?:it|test)\s*\(/g) ?? []).length,
  };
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
  return JSON.stringify(base) === JSON.stringify(head)
    ? []
    : [`${path} changed from ${JSON.stringify(base)} to ${JSON.stringify(head)}`];
}

/** Jobs listed in ci-gate's `needs:` (flow or block style). */
export function ciGateNeeds(ciYaml: string): string[] | null {
  const job = /^ {2}ci-gate:\n((?: {4}.*\n|\s*\n)+)/m.exec(ciYaml.endsWith('\n') ? ciYaml : `${ciYaml}\n`);
  if (!job) return null;
  const body = job[1] ?? '';
  const flow = /^ {4}needs:\s*\[([^\]]*)\]/m.exec(body);
  if (flow)
    return (flow[1] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  const block = /^ {4}needs:\s*\n((?: {6}- .*\n)+)/m.exec(body);
  if (block)
    return (block[1] ?? '')
      .split('\n')
      .map((l) => l.replace(/^\s*-\s*/, '').trim())
      .filter(Boolean);
  return null;
}

export interface LabelEvent {
  event: string;
  label?: { name: string };
  actor?: { login: string } | null;
  performed_via_github_app?: { slug: string } | null;
  created_at?: string;
}

/**
 * Labels whose most recent `labeled` event came from the owner, not via any GitHub App, and happened
 * after `since` (the PR's latest push), so a label never covers commits pushed after it.
 */
export function trustedLabels(
  current: string[],
  events: LabelEvent[],
  owner: string,
  since: string,
): string[] {
  const after = Date.parse(since);
  if (Number.isNaN(after)) return [];
  return current.filter((name) => {
    const last = events
      .filter((e) => e.event === 'labeled' && e.label?.name === name)
      .sort((a, b) => Date.parse(a.created_at ?? '') - Date.parse(b.created_at ?? ''))
      .at(-1);
    return (
      !!last &&
      last.actor?.login === owner &&
      !last.performed_via_github_app &&
      Date.parse(last.created_at ?? '') > after
    );
  });
}

export interface Change {
  status: string; // A, M, D (renames are reported as D + A)
  path: string;
  deletions: number;
}

export interface Input {
  changes: Change[];
  baseFiles: Record<string, string>;
  headFiles: Record<string, string>;
  testChangesDiff: string;
  labels: string[];
  isRelease: boolean;
}

export function checkIntegrity(input: Input): string[] {
  const problems: string[] = [];
  const { changes, baseFiles, headFiles, testChangesDiff, labels } = input;
  const mentioned = (p: string) => testChangesDiff.includes(p);

  for (const c of changes) {
    if (PROTECTED.some((p) => c.path.startsWith(p)) && c.status !== 'A') {
      if (!(labels.includes('integrity-change') && mentioned(c.path))) {
        problems.push(`${c.path}: protected integrity file changed (needs the coach; see docs/TESTING.md)`);
      }
    }
  }

  for (const [path, src] of Object.entries(headFiles)) {
    if (isTestFile(path)) problems.push(...findMarkers(path, src));
  }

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
  for (const [path, src] of Object.entries(headFiles)) {
    if (path === 'package.json' || path.startsWith('.github/'))
      problems.push(...findForbiddenFlags(path, src));
    problems.push(...findGateNameSpoofs(path, src));
  }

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

  const before = sumCounts(baseFiles);
  const after = sumCounts(headFiles);
  for (const [layer, n] of Object.entries(before)) {
    if ((after[layer] ?? 0) < n)
      problems.push(`${layer} test count dropped from ${n} to ${after[layer] ?? 0}`);
  }

  for (const c of changes) {
    if (c.path.startsWith(BASELINES)) {
      if (c.status === 'A') continue;
      if (!labels.includes('update-baselines')) {
        problems.push(`${c.path}: baseline changed without the coach-applied update-baselines label`);
      }
      if (!mentioned(c.path)) problems.push(`${c.path}: baseline changed without a ${TEST_CHANGES} entry`);
    } else if (isTestFile(c.path) && (c.status === 'D' || (c.status !== 'A' && c.deletions > 0))) {
      if (!mentioned(c.path))
        problems.push(`${c.path}: existing test changed without a ${TEST_CHANGES} entry`);
    } else if (RUNNER_CONFIGS.includes(c.path) && c.status !== 'A' && !mentioned(c.path)) {
      problems.push(`${c.path}: test-runner config changed without a ${TEST_CHANGES} entry`);
    }
  }

  const baseCi = baseFiles[CI_FILE];
  const headCi = headFiles[CI_FILE];
  if (headCi !== undefined) {
    const headNeeds = ciGateNeeds(headCi);
    if (!headNeeds) problems.push(`${CI_FILE}: ci-gate job or its needs list is missing`);
    else {
      if (!headNeeds.includes('integrity')) problems.push(`${CI_FILE}: ci-gate must need integrity`);
      for (const job of (baseCi !== undefined ? ciGateNeeds(baseCi) : null) ?? []) {
        if (!headNeeds.includes(job)) problems.push(`${CI_FILE}: ci-gate no longer needs ${job}`);
      }
    }
  }

  const tc = headFiles[TEST_CHANGES] ?? '';
  if (input.isRelease && /^- QUARANTINED:/m.test(tc))
    problems.push('a test is quarantined: releases are blocked');

  return problems;
}

// ---------------------------------------------------------------------------------------------

function git(...args: string[]): string {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

function filesAt(sha: string, wanted: (p: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of git('ls-tree', '-r', '-z', '--name-only', sha).split('\0').filter(Boolean)) {
    if (wanted(p)) out[p] = git('show', `${sha}:${p}`);
  }
  return out;
}

/** Every page of a list endpoint (GitHub returns at most 100 items a page). */
async function githubAll<T>(path: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= 50; page++) {
    const items = await github<T[]>(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    all.push(...items);
    if (items.length < 100) return all;
  }
  throw new Error(`${path}: more than 50 pages`);
}

async function github<T>(path: string): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY ?? ''}${path}`, {
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN ?? ''}`,
      Accept: 'application/vnd.github+json',
    },
  });
  if (!res.ok) throw new Error(`GitHub API ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Labels fail closed: any API error means no label counts, but the rest of the check still runs. */
async function resolveTrustedLabels(head: string): Promise<string[]> {
  try {
    return await fetchTrustedLabels(head);
  } catch (e) {
    console.warn(`labels ignored: ${(e as Error).message}`);
    return [];
  }
}

async function fetchTrustedLabels(head: string): Promise<string[]> {
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPOSITORY) return [];
  let pr = process.env.PR_NUMBER;
  if (!pr) {
    const pulls = await github<{ number: number }[]>(`/commits/${head}/pulls`);
    pr = pulls[0] ? String(pulls[0].number) : '';
  }
  if (!pr) return [];
  const issue = await github<{ labels: { name: string }[] }>(`/issues/${pr}`);
  if (issue.labels.length === 0) return [];
  const pull = await github<{ head: { ref: string; sha: string } }>(`/pulls/${pr}`);
  // The latest push to the PR's branch must be the PR's head; its time bounds the labels.
  const [push] = await github<{ after: string; timestamp: string }[]>(
    `/activity?ref=${encodeURIComponent(`refs/heads/${pull.head.ref}`)}&activity_type=push&per_page=1`,
  );
  if (!push || push.after !== pull.head.sha) throw new Error('latest push does not match the PR head');
  const events = await githubAll<LabelEvent>(`/issues/${pr}/events`);
  const [owner = ''] = process.env.GITHUB_REPOSITORY.split('/');
  return trustedLabels(
    issue.labels.map((l) => l.name),
    events,
    owner,
    push.timestamp,
  );
}

async function main(): Promise<void> {
  const head = process.env.HEAD_SHA ?? 'HEAD';
  const base = git('merge-base', process.env.BASE_SHA ?? 'origin/main', head).trim();
  const range = `${base}...${head}`;

  const deletions = new Map<string, number>();
  // -z everywhere: without it git quotes unusual paths and they stop matching (review finding #6).
  for (const rec of git('diff', '--numstat', '-z', '--no-renames', range).split('\0').filter(Boolean)) {
    const [, del, path] = rec.split('\t') as [string, string, string];
    deletions.set(path, del === '-' ? 1 : Number(del));
  }
  const fields = git('diff', '--name-status', '-z', '--no-renames', range).split('\0').filter(Boolean);
  const changes: Change[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const status = fields[i] ?? '';
    const path = fields[i + 1] ?? '';
    changes.push({
      status: status.charAt(0),
      path,
      deletions: deletions.get(path) ?? 0,
    });
  }

  const watched = (p: string) =>
    isTestFile(p) ||
    p === 'package.json' ||
    p.startsWith('.github/') ||
    ['quality/thresholds.json', TEST_CHANGES, ...RUNNER_CONFIGS].includes(p);
  const testChangesDiff = git('diff', '--no-renames', range, '--', TEST_CHANGES)
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .join('\n');
  const labels = await resolveTrustedLabels(head);

  const problems = checkIntegrity({
    changes,
    baseFiles: filesAt(base, watched),
    headFiles: filesAt(head, watched),
    testChangesDiff,
    labels,
    isRelease: process.env.IS_RELEASE === 'true',
  });

  console.log(`merge-base ${base} · head ${head} · coach-applied labels: ${labels.join(', ') || 'none'}`);
  console.log(`test counts at head: ${JSON.stringify(sumCounts(filesAt(head, isTestFile)))}`);
  if (problems.length) {
    console.error(`✗ test-integrity: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log('✓ test-integrity');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(`✗ test-integrity crashed: ${(e as Error).stack ?? String(e)}`);
    process.exit(1);
  });
}
