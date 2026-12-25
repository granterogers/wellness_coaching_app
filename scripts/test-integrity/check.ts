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
 *     baseline changes need a docs/TEST_CHANGES.md entry naming the file;
 *  6b. any baseline change (added, changed or deleted) also needs the coach-applied
 *     `integrity-change` label and the before/after report: the newest run of the protected
 *     baselines workflow for the PR, dispatched from main, must have succeeded and its manifest
 *     (read from the job log) must list exactly the PR's changed images by blob. Baselines are
 *     regular files. The PR may change nothing else but docs, PROGRESS.md and brand-new e2e specs,
 *     so nothing in it can explain away a regression. One exception (coach decision 2026-12-14): a
 *     PR that adds `- REDESIGN: <screen>, …` to docs/TEST_CHANGES.md may also change app code and
 *     assets (src/, public/, index.html), but only those screens' baselines. The run must be on
 *     the default branch's history, and its commit job may run no PR code. Changing an existing
 *     visual spec, playwright.config.ts's screenshot settings, or anything that decides how tests
 *     are compiled or run (tsconfigs, .npmrc, pnpm-workspace.yaml, adding or deleting a Playwright
 *     config, existing e2e helpers) also needs the label;
 *  6c. no test step may swallow failures or write files: no `continue-on-error` (except the
 *     baselines workflow's compare step) or `||` after a test runner, and every ci.yml job that
 *     runs tests ends with the clean-tree guard, so no update flag, however spelled, can rewrite a
 *     snapshot or baseline and pass;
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
  '.github/workflows/baselines.yml',
];
export const TEST_CHANGES = 'docs/TEST_CHANGES.md';
export const BASELINES = 'e2e/__baselines__/';
const RUNNER_CONFIGS_LIST = ['vitest.config.ts', 'playwright.config.ts', 'supabase/functions/deno.json'];
/**
 * What a PR that changes baselines may also change: nothing that could alter a screenshot or how
 * it is compared (code, styles, dependencies, configs, existing specs), only docs and new specs.
 */
export const mayAccompanyBaselines = (c: { status: string; path: string }): boolean =>
  c.path.startsWith(BASELINES) ||
  c.path.startsWith('docs/') ||
  c.path === 'PROGRESS.md' ||
  (c.status === 'A' && /^e2e\/[\w-]+\.spec\.ts$/.test(c.path));
const NEW_SPEC = /^e2e\/[\w-]+\.spec\.ts$/;
/**
 * What a declared redesign (`- REDESIGN: today, week` added to docs/TEST_CHANGES.md) may change
 * besides its screens' baselines: app code and assets, docs and new specs. An allow list, so nothing
 * that takes or compares screenshots (e2e helpers or tsconfig, configs, .npmrc, dependencies,
 * workflows, scripts, protected files) can ride along, and a regression on any other screen fails.
 */
export const mayAccompanyRedesign = (c: { status: string; path: string }): boolean =>
  c.path.startsWith('src/') ||
  c.path.startsWith('public/') ||
  c.path === 'index.html' ||
  c.path.startsWith('docs/') ||
  c.path === 'PROGRESS.md' ||
  (c.status === 'A' && NEW_SPEC.test(c.path));
/**
 * Screens the PR declares as redesigned: `- REDESIGN: a, b` lines it adds to TEST_CHANGES. A screen
 * is a baseline file-name prefix (`today`), optionally qualified by its spec (`visual.spec.ts/today`).
 */
export function redesignedScreens(testChangesDiff: string): string[] {
  const screen = String.raw`(?:[\w.-]+/)?[a-z0-9-]+`;
  const out: string[] = [];
  for (const m of testChangesDiff.matchAll(
    new RegExp(`^\\+\\s*- REDESIGN: (${screen}(?:, *${screen})*)`, 'gm'),
  )) {
    out.push(...(m[1] ?? '').split(',').map((x) => x.trim()));
  }
  return out;
}
/**
 * A baseline belongs to screen `s` when its file name starts with `s-` (every name ends in
 * `-<project>.png`), or, for `spec/s`, when its path under the baselines folder starts with `spec/s-`.
 */
export const baselineOfScreen = (path: string, screen: string): boolean => {
  if (!path.startsWith(BASELINES)) return false;
  const rel = path.slice(BASELINES.length);
  return screen.includes('/')
    ? rel.startsWith(`${screen}-`)
    : rel.slice(rel.lastIndexOf('/') + 1).startsWith(`${screen}-`);
};
/** The protected baselines workflow's run title for PR `n` (its `run-name`). */
export const baselinesRunTitle = (pr: string): string => `Baselines for PR #${pr}`;
/** The baselines workflow's job that verifies and commits the images and prints the manifest. */
export const BASELINES_MANIFEST_JOB = 'Commit the reviewed images';
export interface WorkflowRun {
  id: number;
  path: string;
  event: string;
  head_branch: string | null;
  head_sha: string;
  conclusion: string | null;
  display_title: string;
  created_at: string;
}
/**
 * The run whose report counts: the newest run of the protected baselines workflow for this PR,
 * dispatched from the default branch (so main's copy of the workflow and its actions ran, not the
 * PR's). If that newest run did not succeed, no report counts.
 */
export function latestBaselineRun(
  runs: WorkflowRun[],
  pr: string,
  defaultBranch: string,
): WorkflowRun | undefined {
  const latest = runs
    .filter(
      (r) =>
        r.path === BASELINES_WORKFLOW &&
        r.event === 'workflow_dispatch' &&
        r.head_branch === defaultBranch &&
        r.display_title === baselinesRunTitle(pr),
    )
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .at(-1);
  return latest?.conclusion === 'success' ? latest : undefined;
}
/**
 * A run counts only if its commit is in the default branch's history (GitHub's compare of
 * `<run sha>...<branch tip sha>` is `ahead` or `identical`; the tip is looked up as
 * `refs/heads/<default>`, never by bare name, which a tag could shadow) and it ran the same
 * baselines workflow the default branch has now (so an older, since-fixed version can't be
 * replayed). A tag or branch merely named like the default branch can't produce a report.
 */
export const onDefaultBranchHistory = (compareStatus: string): boolean =>
  compareStatus === 'ahead' || compareStatus === 'identical';
export function verifiedRunCounts(v: {
  compareStatus: string;
  workflowBlobAtRun: string;
  workflowBlobAtTip: string;
}): boolean {
  return (
    onDefaultBranchHistory(v.compareStatus) &&
    /^[0-9a-f]{40}$/.test(v.workflowBlobAtTip) &&
    v.workflowBlobAtRun === v.workflowBlobAtTip
  );
}
/**
 * The manifest the commit job prints, one `baseline-report: <path> <blob sha|deleted>` line per
 * image, read from the job's log (which nobody can edit). Only output lines count: each log line is
 * a timestamp, a space, then the output, so echoed commands never match.
 */
export function parseBaselineManifest(log: string): string[] {
  return [...log.matchAll(/^\S+Z baseline-report: (\S+) ([0-9a-f]{40}|deleted)\r?$/gm)].map(
    (m) => `${m[1] ?? ''} ${m[2] ?? ''}`,
  );
}
/**
 * Files that decide how every test is compiled or run (a new `e2e/tsconfig.json` can remap
 * `@playwright/test`; `.npmrc` can preload code into every worker; an existing e2e helper can wrap
 * the comparison). Any change to them needs the coach-applied label and an entry. playwright.config.ts
 * itself is a runner config; only its screenshot settings, or adding or deleting a config, need the
 * label.
 */
export const guardsHowTestsRun = (c: { status: string; path: string }): boolean =>
  /(?:^|\/)(?:ts|js)config[\w.-]*\.json$/.test(c.path) ||
  c.path === '.npmrc' ||
  c.path === 'pnpm-workspace.yaml' ||
  (/^playwright\.config\.[cm]?[jt]s$/.test(c.path) &&
    !(c.path === 'playwright.config.ts' && c.status === 'M')) ||
  (c.path.startsWith('e2e/') && !c.path.startsWith(BASELINES) && !isTestFile(c.path) && c.status !== 'A');
/** Lines of playwright.config.ts that decide how screenshots are compared or where they live. */
export const visualSettings = (config: string): string[] =>
  config.split('\n').filter((l) => /snapshot|screenshot|maxDiffPixel|threshold|stylePath/i.test(l));
/** Files that decide which tests run and how; any change needs an entry. */
export const RUNNER_CONFIGS = RUNNER_CONFIGS_LIST;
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

/** The visual-baselines workflow (protected): the only workflow allowed `continue-on-error`. */
export const BASELINES_WORKFLOW = '.github/workflows/baselines.yml';
/** A test runner invocation on a line of a workflow or package.json script. */
const TEST_RUN =
  /\b(?:playwright\s+test|vitest|(?:pnpm|npm|yarn)\s+(?:run\s+)?test(?::[\w:-]+)?|supabase\s+test|deno\s+test)\b/;
/**
 * Update flags: `-u` / `-uall` (Playwright) and `-u` / `--update` (Vitest) after a test runner, or
 * next to Playwright's project/grep options (matrix values expanded into a test command later).
 */
const SHORT_UPDATE = /(?:^|[\s'"(=])-u\w*(?=$|[\s'"=;)|&])/;
const LONG_UPDATE = /--update(?:Snapshots?)?(?=$|[\s'"=;)|&])/;
const nearTestRun = (line: string) => TEST_RUN.test(line) || /--(?:project|grep)\b/.test(line);
const forbidden = (line: string) =>
  FORBIDDEN_FLAGS.test(line) || (nearTestRun(line) && (SHORT_UPDATE.test(line) || LONG_UPDATE.test(line)));

export function findForbiddenFlags(path: string, source: string): string[] {
  return source
    .split('\n')
    .filter((line) => forbidden(line) && !line.trimStart().startsWith('#'))
    .map((line) => `${path}: forbidden test flag in "${line.trim()}"`);
}

/** Steps that turn a failing test into a passing job. */
export function findSwallowedFailures(path: string, source: string): string[] {
  if (!path.startsWith('.github/')) return [];
  return source.split('\n').flatMap((line) => {
    if (line.trimStart().startsWith('#')) return [];
    if (
      /^\s*(?:-\s*)?continue-on-error\s*:(?!\s*false\s*(?:#.*)?$)/.test(line) &&
      path !== BASELINES_WORKFLOW
    )
      return [`${path}: continue-on-error is only allowed in ${BASELINES_WORKFLOW} ("${line.trim()}")`];
    if (TEST_RUN.test(line) && /\|\|/.test(line))
      return [`${path}: a test command may not be followed by || ("${line.trim()}")`];
    return [];
  });
}

/** The step every ci.yml job that runs tests must end with (after its last test command). */
export const CLEAN_TREE_GUARD = [
  '      - name: Tests wrote no files (no snapshot or baseline updates)',
  '        if: always()',
  '        run: git diff --exit-code && test -z "$(git status --porcelain --untracked-files=all)"',
].join('\n');

/** ci.yml jobs whose tests could write files without ending in CLEAN_TREE_GUARD. */
export function findUnguardedJobs(ciYaml: string): string[] {
  const text = ciYaml.endsWith('\n') ? ciYaml : `${ciYaml}\n`;
  const problems: string[] = [];
  for (const m of text.matchAll(/^ {2}([\w-]+):\n((?: {4}.*\n|\s*\n)+)/gm)) {
    const [, job = '', body = ''] = m;
    const lines = body.split('\n');
    const lastTest = lines.findLastIndex((l) => TEST_RUN.test(l) && !l.trimStart().startsWith('#'));
    if (lastTest < 0) continue;
    const guard = body.lastIndexOf(CLEAN_TREE_GUARD);
    const lastTestOffset = lines.slice(0, lastTest + 1).join('\n').length;
    if (guard < lastTestOffset)
      problems.push(`${CI_FILE}: job ${job} runs tests but doesn't end with the clean-tree guard step`);
  }
  return problems;
}

/** The baselines workflow may only be started by hand (never reused as a CI job). */
export function checkBaselinesWorkflow(source: string): string[] {
  const src = source.endsWith('\n') ? source : `${source}\n`;
  const problems: string[] = [];
  const on = /^on:\s*\n((?: {2}.*\n|\s*\n)+)/m.exec(src);
  const triggers = [...(on?.[1] ?? '').matchAll(/^ {2}([\w-]+):/gm)].map((t) => t[1]);
  if (!(triggers.length === 1 && triggers[0] === 'workflow_dispatch'))
    problems.push(`${BASELINES_WORKFLOW}: its only trigger must be workflow_dispatch`);
  // The job whose log check.ts trusts runs no PR code and prints nothing the PR controls. A
  // backstop: the workflow itself is protected and reviewed.
  const jobs = [...src.matchAll(/^ {2}[\w-]+:\n((?: {4}.*\n|\s*\n)+)/gm)].filter((m) =>
    new RegExp(`^ {4}name: ['"]?${BASELINES_MANIFEST_JOB}['"]?\\s*$`, 'm').test(m[1] ?? ''),
  );
  if (jobs.length !== 1) {
    problems.push(`${BASELINES_WORKFLOW}: needs exactly one job named '${BASELINES_MANIFEST_JOB}'`);
  }
  const banned =
    /\b(?:pnpm|npm|npx|yarn|node|deno|bun|python3?|make|cat|bash|sh|source)\b|\bplaywright\s|\bgit\s+(?:--no-pager\s+)?(?:log|show|cat-file)\b|uses:\s*\.\/|run:\s*\.\//;
  for (const job of jobs) {
    for (const line of (job[1] ?? '').split('\n')) {
      if (/^\s*shell:\s*bash\s*$/.test(line)) continue;
      if (banned.test(line.replace(/#.*$/, '')))
        problems.push(
          `${BASELINES_WORKFLOW}: '${BASELINES_MANIFEST_JOB}' may not run PR code or print PR text: ${line.trim()}`,
        );
    }
  }
  return problems;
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
  /** Head blob sha of each changed baseline (absent for deleted ones). */
  baselineBlobs?: Record<string, string>;
  /** Changed baselines that are not regular files at head (symlinks, submodules, executables). */
  irregularBaselines?: string[];
  /** `<path> <blob|deleted>` manifest of the latest verified baselines run for this PR. */
  reportedBaselines?: string[];
}

export function checkIntegrity(input: Input): string[] {
  const problems: string[] = [];
  const { changes, baseFiles, headFiles, testChangesDiff, labels } = input;
  // A whole path, not a prefix of a longer one (`a.png` is not mentioned by `a.png.old`).
  const mentioned = (p: string) =>
    new RegExp(`(?:^|[^\\w./-])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w./-])`, 'm').test(
      testChangesDiff,
    );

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
    problems.push(...findSwallowedFailures(path, src));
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

  const screens = redesignedScreens(testChangesDiff);
  const others = changes
    .filter((c) =>
      screens.length ? !c.path.startsWith(BASELINES) && !mayAccompanyRedesign(c) : !mayAccompanyBaselines(c),
    )
    .map((c) => c.path);
  const reported = new Set(input.reportedBaselines ?? []);
  const changedBaselines = new Set(changes.filter((c) => c.path.startsWith(BASELINES)).map((c) => c.path));
  const seen = new Set<string>();
  for (const entry of reported) {
    const path = entry.slice(0, entry.lastIndexOf(' '));
    if (!changedBaselines.has(path)) {
      problems.push(`${path}: the latest baselines report lists an image this PR doesn't change`);
    }
    if (seen.has(path)) problems.push(`${path}: the latest baselines report lists this image twice`);
    seen.add(path);
  }
  for (const c of changes) {
    if (guardsHowTestsRun(c) && !(labels.includes('integrity-change') && mentioned(c.path))) {
      problems.push(
        `${c.path}: changes how tests are compiled or run (needs the coach-applied integrity-change label and an entry)`,
      );
    }
  }
  const pwBase = baseFiles['playwright.config.ts'];
  if (
    pw !== undefined &&
    pwBase !== undefined &&
    JSON.stringify(visualSettings(pwBase)) !== JSON.stringify(visualSettings(pw)) &&
    !(labels.includes('integrity-change') && mentioned('playwright.config.ts'))
  ) {
    problems.push(
      'playwright.config.ts: screenshot settings changed (needs the coach-applied integrity-change label and an entry)',
    );
  }
  for (const c of changes) {
    if (c.path.startsWith(BASELINES)) {
      if ((input.irregularBaselines ?? []).includes(c.path)) {
        problems.push(`${c.path}: baselines must be regular files`);
      }
      if (!labels.includes('integrity-change')) {
        problems.push(`${c.path}: baseline changed without the coach-applied integrity-change label`);
      }
      if (!mentioned(c.path)) problems.push(`${c.path}: baseline changed without a ${TEST_CHANGES} entry`);
      const blob = c.status === 'D' ? 'deleted' : (input.baselineBlobs?.[c.path] ?? '');
      if (!blob || !reported.has(`${c.path} ${blob}`)) {
        problems.push(`${c.path}: baseline changed without the latest baselines report covering this image`);
      }
      if (screens.length && !screens.some((s) => baselineOfScreen(c.path, s))) {
        problems.push(
          `${c.path}: a redesign PR may only change baselines of the screens it declares (${screens.join(', ')})`,
        );
      }
      if (others.length) {
        problems.push(
          screens.length
            ? `${c.path}: a redesign PR may not change how screenshots are taken or compared (${others.slice(0, 3).join(', ')})`
            : `${c.path}: a PR that changes baselines may only also change docs and new e2e specs (${others.slice(0, 3).join(', ')})`,
        );
      }
    } else if (
      c.status !== 'A' &&
      /\b(?:toHaveScreenshot|toMatchSnapshot|toMatchAriaSnapshot)\s*\(/.test(baseFiles[c.path] ?? '') &&
      !(labels.includes('integrity-change') && mentioned(c.path))
    ) {
      problems.push(
        `${c.path}: a visual spec changed (needs the coach-applied integrity-change label and an entry)`,
      );
    } else if (isTestFile(c.path) && (c.status === 'D' || (c.status !== 'A' && c.deletions > 0))) {
      if (!mentioned(c.path))
        problems.push(`${c.path}: existing test changed without a ${TEST_CHANGES} entry`);
    } else if (RUNNER_CONFIGS.includes(c.path) && c.status !== 'A' && !mentioned(c.path)) {
      problems.push(`${c.path}: test-runner config changed without a ${TEST_CHANGES} entry`);
    }
  }

  const baseCi = baseFiles[CI_FILE];
  const headCi = headFiles[CI_FILE];
  if (headCi !== undefined) problems.push(...findUnguardedJobs(headCi));
  const bw = headFiles[BASELINES_WORKFLOW];
  if (bw !== undefined) problems.push(...checkBaselinesWorkflow(bw));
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

async function prNumber(head: string): Promise<string> {
  if (process.env.PR_NUMBER) return process.env.PR_NUMBER;
  const pulls = await github<{ number: number; head: { sha: string }; merge_commit_sha: string | null }[]>(
    `/commits/${head}/pulls`,
  );
  const pr = pulls.find((p) => p.head.sha === head || p.merge_commit_sha === head);
  return pr ? String(pr.number) : '';
}

async function githubText(path: string): Promise<string> {
  // The logs endpoint redirects to a signed URL; fetch drops the token on the cross-origin hop.
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY ?? ''}${path}`, {
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN ?? ''}` },
  });
  if (!res.ok) throw new Error(`GitHub API ${path}: HTTP ${res.status}`);
  return res.text();
}

/**
 * The manifest of the latest verified baselines run for this PR (see latestBaselineRun), read from
 * its commit job's log. Fails closed: any API error or missing run means no report counts.
 */
async function resolveReportedBaselines(head: string): Promise<string[]> {
  try {
    if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPOSITORY) return [];
    const pr = await prNumber(head);
    if (!pr) return [];
    const repo = await github<{ default_branch: string }>('');
    const { workflow_runs: runs } = await github<{ workflow_runs: WorkflowRun[] }>(
      `/actions/workflows/baselines.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(repo.default_branch)}&per_page=100`,
    );
    const run = latestBaselineRun(runs, pr, repo.default_branch);
    if (!run) return [];
    // The tip by its full ref, so a tag named like the branch can't stand in for it.
    const tip = await github<{ object: { sha: string } }>(
      `/git/ref/heads/${encodeURIComponent(repo.default_branch)}`,
    );
    const cmp = await github<{ status: string }>(`/compare/${run.head_sha}...${tip.object.sha}`);
    const blobAt = async (ref: string) =>
      (await github<{ sha: string }>(`/contents/${BASELINES_WORKFLOW}?ref=${ref}`)).sha;
    const counts = verifiedRunCounts({
      compareStatus: cmp.status,
      workflowBlobAtRun: await blobAt(run.head_sha),
      workflowBlobAtTip: await blobAt(tip.object.sha),
    });
    if (!counts) return [];
    const { jobs } = await github<{ jobs: { id: number; name: string; conclusion: string | null }[] }>(
      `/actions/runs/${run.id}/jobs?per_page=100`,
    );
    const named = jobs.filter((j) => j.name === BASELINES_MANIFEST_JOB);
    const job = named.length === 1 && named[0]?.conclusion === 'success' ? named[0] : undefined;
    if (!job) return [];
    return parseBaselineManifest(await githubText(`/actions/jobs/${job.id}/logs`));
  } catch (e) {
    console.warn(`baseline reports ignored: ${(e as Error).message}`);
    return [];
  }
}

async function fetchTrustedLabels(head: string): Promise<string[]> {
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPOSITORY) return [];
  const pr = await prNumber(head);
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
  const changedBaselines = changes.filter((c) => c.path.startsWith(BASELINES));
  const baselineBlobs: Record<string, string> = {};
  const irregularBaselines: string[] = [];
  for (const c of changedBaselines) {
    if (c.status === 'D') continue;
    // `<mode> <type> <sha>\t<path>`; only plain files (100644) count, never symlinks or submodules.
    const [meta = ''] = git('ls-tree', '-z', head, '--', c.path).split('\t');
    const [mode, , sha = ''] = meta.split(' ');
    baselineBlobs[c.path] = sha;
    if (mode !== '100644') irregularBaselines.push(c.path);
  }
  const reportedBaselines = changedBaselines.length ? await resolveReportedBaselines(head) : [];

  const problems = checkIntegrity({
    changes,
    baseFiles: filesAt(base, watched),
    headFiles: filesAt(head, watched),
    testChangesDiff,
    labels,
    isRelease: process.env.IS_RELEASE === 'true',
    baselineBlobs,
    irregularBaselines,
    reportedBaselines,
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
