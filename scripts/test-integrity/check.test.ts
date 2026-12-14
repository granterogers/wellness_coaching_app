import { describe, expect, it } from 'vitest';
import {
  BASELINES_WORKFLOW,
  CLEAN_TREE_GUARD,
  baselineOfScreen,
  checkBaselinesWorkflow,
  checkIntegrity,
  BASELINES_MANIFEST_JOB,
  baselinesRunTitle,
  guardsHowTestsRun,
  latestBaselineRun,
  onDefaultBranchHistory,
  verifiedRunCounts,
  parseBaselineManifest,
  redesignedScreens,
  type WorkflowRun,
  findSwallowedFailures,
  findUnguardedJobs,
  compareThresholds,
  findForbiddenFlags,
  countTests,
  findMarkers,
  isTestFile,
  type Input,
} from './check.ts';

// Marker fixtures are assembled at runtime so this file does not trip its own check.
const dot = (a: string, b: string) => `${a}.${b}(`;

const thresholds = JSON.stringify({
  coverage: { lines: 90 },
  bundle: { clientInitialJsGzipKb: 170 },
  retries: { playwright: 0 },
});
const base = (over: Partial<Input> = {}): Input => ({
  changes: [],
  baseFiles: {
    'quality/thresholds.json': thresholds,
    'src/a.test.ts': "it('a', () => {}); it('b', () => {});",
  },
  headFiles: {
    'quality/thresholds.json': thresholds,
    'src/a.test.ts': "it('a', () => {}); it('b', () => {});",
    'playwright.config.ts': 'retries: thresholds.retries.playwright,',
    'vitest.config.ts': 'retry: thresholds.retries.vitest,',
  },
  testChangesDiff: '',
  labels: [],
  isRelease: false,
  ...over,
});

describe('isTestFile', () => {
  it('recognises every layer', () => {
    expect(isTestFile('src/shared/time.test.ts')).toBe(true);
    expect(isTestFile('e2e/smoke.spec.ts')).toBe(true);
    expect(isTestFile('supabase/tests/rls.sql')).toBe(true);
    expect(isTestFile('supabase/functions/ics/index_test.ts')).toBe(true);
    expect(isTestFile('src/shared/time.ts')).toBe(false);
  });
});

describe('findMarkers', () => {
  it.each([
    dot('it', 'only'),
    dot('test', 'skip'),
    dot('describe', 'skip'),
    dot('test', 'fixme'),
    dot('test', 'fail'),
    dot('test.describe', 'only'),
    'x' + 'it(',
    'select ' + 'skip(1)',
    'Deno.test({ name: "x", ' + 'ig' + 'nore: true })',
    're' + 'tries: 2',
  ])('flags %s', (src) => {
    expect(findMarkers('x.test.ts', src)).not.toEqual([]);
  });

  it('allows ordinary tests', () => {
    expect(
      findMarkers('x.test.ts', "test('ok', () => {}); test.describe('g', () => {}); test.step('s', fn)"),
    ).toEqual([]);
  });
});

describe('countTests', () => {
  it('counts per layer', () => {
    expect(countTests('src/a.test.ts', "it('a'); test('b'); test.describe('c'); foo.it('d')")).toEqual({
      layer: 'unit',
      count: 2,
    });
    expect(countTests('e2e/a.spec.ts', "test('a')")).toEqual({ layer: 'e2e', count: 1 });
    expect(countTests('supabase/tests/a.sql', 'select plan(12);')).toEqual({ layer: 'pgtap', count: 12 });
    expect(countTests('supabase/functions/x/a_test.ts', 'Deno.test("a"); Deno.test("b")')).toEqual({
      layer: 'deno',
      count: 2,
    });
  });
});

describe('compareThresholds', () => {
  it('allows tightening and new keys', () => {
    expect(
      compareThresholds(
        { coverage: { lines: 90 }, maxSerious: 1 },
        { coverage: { lines: 95 }, maxSerious: 0, extra: 1 },
      ),
    ).toEqual([]);
  });
  it('flags loosening in both directions and removed keys', () => {
    expect(
      compareThresholds(
        {
          coverage: { lines: 90 },
          bundle: { clientInitialJsGzipKb: 170 },
          axe: { maxSerious: 0 },
          path: 'src/shared/**',
        },
        { coverage: { lines: 89 }, bundle: { clientInitialJsGzipKb: 180 }, path: 'src/**' },
      ),
    ).toEqual([
      'coverage.lines loosened from 90 to 89',
      'bundle.clientInitialJsGzipKb loosened from 170 to 180',
      'axe removed',
      'path changed from "src/shared/**" to "src/**"',
    ]);
  });
});

describe('checkIntegrity', () => {
  it('passes an unchanged suite', () => {
    expect(checkIntegrity(base())).toEqual([]);
  });

  it('passes added tests without a TEST_CHANGES entry', () => {
    const input = base({ changes: [{ status: 'M', path: 'src/a.test.ts', deletions: 0 }] });
    input.headFiles['src/a.test.ts'] = "it('a', () => {}); it('b', () => {}); it('c', () => {});";
    expect(checkIntegrity(input)).toEqual([]);
  });

  it('fails when the test count drops', () => {
    const input = base();
    input.headFiles['src/a.test.ts'] = "it('a', () => {});";
    expect(checkIntegrity(input)).toContain('unit test count dropped from 2 to 1');
  });

  it('fails when an existing test loses lines without a TEST_CHANGES entry, and passes with one', () => {
    const changes = [{ status: 'M', path: 'src/a.test.ts', deletions: 3 }];
    expect(checkIntegrity(base({ changes }))).toEqual([
      'src/a.test.ts: existing test changed without a docs/TEST_CHANGES.md entry',
    ]);
    expect(
      checkIntegrity(base({ changes, testChangesDiff: '+ - src/a.test.ts: assertion was wrong because …' })),
    ).toEqual([]);
  });

  it('fails when a protected file changes', () => {
    const changes = [{ status: 'M', path: 'scripts/test-integrity/check.ts', deletions: 1 }];
    expect(checkIntegrity(base({ changes }))[0]).toMatch(/protected integrity file/);
  });

  it('allows protected files to be created', () => {
    const changes = [{ status: 'A', path: '.github/workflows/test-integrity.yml', deletions: 0 }];
    expect(checkIntegrity(base({ changes }))).toEqual([]);
  });

  it('requires the label, an entry and the report for baseline changes', () => {
    const changes = [{ status: 'M', path: 'e2e/__baselines__/a.png', deletions: 1 }];
    expect(checkIntegrity(base({ changes }))).toHaveLength(3);
    expect(
      checkIntegrity(
        base({
          changes,
          labels: ['integrity-change'],
          testChangesDiff: '+ e2e/__baselines__/a.png',
          baselineBlobs: { 'e2e/__baselines__/a.png': 'a'.repeat(40) },
          reportedBaselines: [`e2e/__baselines__/a.png ${'a'.repeat(40)}`],
        }),
      ),
    ).toEqual([]);
  });

  it('fails when thresholds loosen or retries are added', () => {
    const input = base();
    input.headFiles['quality/thresholds.json'] = JSON.stringify({
      coverage: { lines: 80 },
      bundle: { clientInitialJsGzipKb: 170 },
      retries: { playwright: 1 },
    });
    input.headFiles['playwright.config.ts'] = 're' + 'tries: 2,';
    const problems = checkIntegrity(input);
    expect(problems).toContain('coverage.lines loosened from 90 to 80');
    expect(problems).toContain('retries.playwright loosened from 0 to 1');
    expect(problems).toContain('retries.playwright must be 0');
    expect(problems).toContain('playwright.config.ts: retries must come from quality/thresholds.json');
  });

  it('blocks releases while a test is quarantined', () => {
    const input = base({ isRelease: true });
    input.headFiles['docs/TEST_CHANGES.md'] = '- QUARANTINED: e2e/x.spec.ts (#12)';
    expect(checkIntegrity(input)).toEqual(['a test is quarantined: releases are blocked']);
  });
});

describe('baselines (coach decision 2026-12-14)', () => {
  const png = 'e2e/__baselines__/visual.spec.ts/today-light-desktop-chromium.png';
  const entry = `+ ${png}`;
  const blob = 'b'.repeat(40);
  /** Every changed baseline at blob `blob`, each shown in the report (deleted ones as deleted). */
  const reportFor = (all: Input['changes']) => {
    const changes = all.filter((c) => c.path.startsWith('e2e/__baselines__/'));
    return {
      baselineBlobs: Object.fromEntries(changes.filter((c) => c.status !== 'D').map((c) => [c.path, blob])),
      reportedBaselines: changes.map((c) => `${c.path} ${c.status === 'D' ? 'deleted' : blob}`),
    };
  };
  const labelled = (changes: Input['changes'], testChangesDiff = entry) =>
    checkIntegrity(base({ changes, labels: ['integrity-change'], testChangesDiff, ...reportFor(changes) }));

  it('new baselines need the integrity-change label and an entry too', () => {
    const changes = [{ status: 'A', path: png, deletions: 0 }];
    expect(checkIntegrity(base({ changes, ...reportFor(changes) }))).toEqual([
      `${png}: baseline changed without the coach-applied integrity-change label`,
      `${png}: baseline changed without a docs/TEST_CHANGES.md entry`,
    ]);
    expect(labelled(changes)).toEqual([]);
  });

  it('deleted baselines need the label and an entry', () => {
    const changes = [{ status: 'D', path: png, deletions: 0 }];
    expect(checkIntegrity(base({ changes, testChangesDiff: entry, ...reportFor(changes) }))).toEqual([
      `${png}: baseline changed without the coach-applied integrity-change label`,
    ]);
    expect(labelled(changes)).toEqual([]);
  });

  it('the old update-baselines label no longer counts', () => {
    const changes = [{ status: 'M', path: png, deletions: 1 }];
    expect(
      checkIntegrity(
        base({ changes, labels: ['update-baselines'], testChangesDiff: entry, ...reportFor(changes) }),
      ),
    ).toEqual([`${png}: baseline changed without the coach-applied integrity-change label`]);
  });

  it('an entry must name the whole path, not a longer one', () => {
    const changes = [{ status: 'M', path: png, deletions: 1 }];
    expect(
      checkIntegrity(
        base({
          changes,
          labels: ['integrity-change'],
          testChangesDiff: `+ ${png}.old`,
          ...reportFor(changes),
        }),
      ),
    ).toEqual([`${png}: baseline changed without a docs/TEST_CHANGES.md entry`]);
  });

  it('needs the latest baselines report to cover exactly these bytes', () => {
    const changes = [{ status: 'M', path: png, deletions: 1 }];
    const labelledWith = (reportedBaselines: string[]) =>
      checkIntegrity(
        base({
          changes,
          labels: ['integrity-change'],
          testChangesDiff: entry,
          baselineBlobs: { [png]: blob },
          reportedBaselines,
        }),
      );
    const missing = `${png}: baseline changed without the latest baselines report covering this image`;
    expect(labelledWith([])).toEqual([missing]);
    expect(labelledWith([`${png} ${'c'.repeat(40)}`])).toEqual([missing]);
    expect(labelledWith([`${png} deleted`])).toEqual([missing]);
    expect(labelledWith([`${png} ${blob}`])).toEqual([]);
  });

  it('refuses a report that lists images this PR does not change (e.g. after a reset)', () => {
    const other = 'e2e/__baselines__/visual.spec.ts/today-dark-desktop-chromium.png';
    const changes = [{ status: 'M', path: png, deletions: 1 }];
    expect(
      checkIntegrity(
        base({
          changes,
          labels: ['integrity-change'],
          testChangesDiff: entry,
          baselineBlobs: { [png]: blob },
          reportedBaselines: [`${png} ${blob}`, `${other} ${blob}`],
        }),
      ),
    ).toEqual([`${other}: the latest baselines report lists an image this PR doesn't change`]);
  });

  it('refuses baselines that are not regular files (a symlink could change later unseen)', () => {
    const changes = [{ status: 'A', path: png, deletions: 0 }];
    expect(
      checkIntegrity(
        base({
          changes,
          labels: ['integrity-change'],
          testChangesDiff: entry,
          ...reportFor(changes),
          irregularBaselines: [png],
        }),
      ),
    ).toEqual([`${png}: baselines must be regular files`]);
  });

  it('a missing blob never matches a report', () => {
    const changes = [{ status: 'M', path: png, deletions: 1 }];
    expect(
      checkIntegrity(
        base({
          changes,
          labels: ['integrity-change'],
          testChangesDiff: entry,
          baselineBlobs: {},
          reportedBaselines: [`${png} `],
        }),
      ),
    ).toContain(`${png}: baseline changed without the latest baselines report covering this image`);
  });

  describe('the verified report', () => {
    const run = (over: Partial<WorkflowRun> = {}): WorkflowRun => ({
      id: 1,
      path: BASELINES_WORKFLOW,
      event: 'workflow_dispatch',
      head_branch: 'main',
      head_sha: 'a'.repeat(40),
      conclusion: 'success',
      display_title: baselinesRunTitle('6'),
      created_at: '2026-12-14T10:00:00Z',
      ...over,
    });

    it('takes the newest successful run of the protected workflow from main for this PR', () => {
      const newer = run({ id: 2, created_at: '2026-12-14T11:00:00Z' });
      expect(latestBaselineRun([newer, run()], '6', 'main')?.id).toBe(2);
    });

    it.each([
      ['another workflow', { path: '.github/workflows/x.yml' }],
      ['another event', { event: 'push' }],
      ['dispatched from the PR branch', { head_branch: 'claude/x' }],
      ['another PR', { display_title: baselinesRunTitle('7') }],
    ])('ignores a run from %s', (_why, over) => {
      expect(latestBaselineRun([run(over)], '6', 'main')).toBeUndefined();
    });

    it('counts a run only if its commit is on the default branch (a tag named main is not)', () => {
      expect(onDefaultBranchHistory('identical')).toBe(true);
      expect(onDefaultBranchHistory('ahead')).toBe(true);
      expect(onDefaultBranchHistory('diverged')).toBe(false);
      expect(onDefaultBranchHistory('behind')).toBe(false);
      expect(onDefaultBranchHistory('')).toBe(false);
    });

    it('counts a run only if it ran the workflow the default branch has now', () => {
      const w = 'd'.repeat(40);
      const v = (compareStatus: string, workflowBlobAtRun: string, workflowBlobAtTip: string) =>
        verifiedRunCounts({ compareStatus, workflowBlobAtRun, workflowBlobAtTip });
      expect(v('ahead', w, w)).toBe(true);
      // An older, since-fixed workflow from main's history:
      expect(v('ahead', 'e'.repeat(40), w)).toBe(false);
      // A tag named main with its own commit is not in the branch's history:
      expect(v('diverged', w, w)).toBe(false);
      expect(v('identical', '', '')).toBe(false);
    });

    it('counts no report when the newest run did not succeed', () => {
      const failed = run({ id: 2, created_at: '2026-12-14T11:00:00Z', conclusion: 'failure' });
      expect(latestBaselineRun([run(), failed], '6', 'main')).toBeUndefined();
    });

    it('reads only output lines of the job log, never echoed commands', () => {
      const log = [
        '2026-12-14T10:00:00.1234567Z ##[group]Run printf "baseline-report: %s %s\\n" "$p" "$b"',
        `2026-12-14T10:00:00.1234567Z printf 'baseline-report: ${png} ${blob}'`,
        `2026-12-14T10:00:01.0000000Z baseline-report: ${png} ${blob}`,
        '2026-12-14T10:00:01.0000000Z baseline-report: e2e/__baselines__/x.png deleted\r',
        '2026-12-14T10:00:01.0000000Z baseline-report: e2e/__baselines__/y.png abc',
        `baseline-report: ${png} ${'c'.repeat(40)}`,
      ].join('\n');
      expect(parseBaselineManifest(log)).toEqual([`${png} ${blob}`, 'e2e/__baselines__/x.png deleted']);
    });
  });

  it('refuses a report that lists one image twice', () => {
    const changes = [{ status: 'M', path: png, deletions: 1 }];
    expect(
      checkIntegrity(
        base({
          changes,
          labels: ['integrity-change'],
          testChangesDiff: entry,
          baselineBlobs: { [png]: blob },
          reportedBaselines: [`${png} ${blob}`, `${png} ${'c'.repeat(40)}`],
        }),
      ),
    ).toEqual([`${png}: the latest baselines report lists this image twice`]);
  });

  it.each([
    ['A', 'e2e/tsconfig.json'],
    ['A', 'e2e/jsconfig.json'],
    ['M', 'tsconfig.json'],
    ['M', 'tsconfig.node.json'],
    ['A', '.npmrc'],
    ['M', 'pnpm-workspace.yaml'],
    ['A', 'playwright.config.mjs'],
    ['D', 'playwright.config.ts'],
    ['M', 'e2e/helpers.ts'],
    ['D', 'e2e/helpers.ts'],
  ])('%s %s changes how tests run: needs the label and an entry', (status, path) => {
    const changes = [{ status, path, deletions: 1 }];
    expect(guardsHowTestsRun({ status, path })).toBe(true);
    const problem = `${path}: changes how tests are compiled or run (needs the coach-applied integrity-change label and an entry)`;
    expect(checkIntegrity(base({ changes, testChangesDiff: `+ ${path}` }))).toContain(problem);
    expect(
      checkIntegrity(base({ changes, labels: ['integrity-change'], testChangesDiff: `+ ${path}` })),
    ).not.toContain(problem);
  });

  it.each([
    ['M', 'playwright.config.ts'],
    ['A', 'e2e/helpers.ts'],
    ['M', 'e2e/smoke.spec.ts'],
    ['M', 'src/app/App.tsx'],
    ['M', 'vite.config.ts'],
  ])('%s %s is not one of them', (status, path) => {
    expect(guardsHowTestsRun({ status, path })).toBe(false);
  });

  it('changing an existing visual spec needs the label and an entry', () => {
    const spec = 'e2e/visual.spec.ts';
    const changes = [{ status: 'M', path: spec, deletions: 0 }];
    const input = (over: Partial<Input>) => {
      const i = base({ changes, ...over });
      i.baseFiles[spec] = "test('a', async () => { await expect(page).toHaveScreenshot('a.png'); });";
      i.headFiles[spec] =
        "test('a', async () => { await expect(page).toHaveScreenshot('a.png', { maxDiffPixelRatio: 1 }); });";
      return i;
    };
    const problem = `${spec}: a visual spec changed (needs the coach-applied integrity-change label and an entry)`;
    expect(checkIntegrity(input({ testChangesDiff: `+ ${spec}` }))).toEqual([problem]);
    expect(checkIntegrity(input({ labels: ['integrity-change'] }))).toEqual([problem]);
    expect(checkIntegrity(input({ labels: ['integrity-change'], testChangesDiff: `+ ${spec}` }))).toEqual([]);
  });

  it("changing playwright.config.ts's screenshot settings needs the label and an entry", () => {
    const cfg = (extra: string) => `retries: thresholds.retries.playwright,\n${extra}`;
    const input = (extra: string, over: Partial<Input> = {}) => {
      const i = base({
        changes: [{ status: 'M', path: 'playwright.config.ts', deletions: 1 }],
        testChangesDiff: '+ playwright.config.ts',
        ...over,
      });
      i.baseFiles['playwright.config.ts'] = cfg(
        '  expect: { toHaveScreenshot: { maxDiffPixels: 0 } },\n  projects: []',
      );
      i.headFiles['playwright.config.ts'] = cfg(extra);
      return i;
    };
    const problem =
      'playwright.config.ts: screenshot settings changed (needs the coach-applied integrity-change label and an entry)';
    expect(
      checkIntegrity(input('  expect: { toHaveScreenshot: { maxDiffPixels: 500 } },\n  projects: []')),
    ).toEqual([problem]);
    expect(
      checkIntegrity(
        input('  expect: { toHaveScreenshot: { maxDiffPixels: 500 } },\n  projects: []', {
          labels: ['integrity-change'],
        }),
      ),
    ).toEqual([]);
    expect(
      checkIntegrity(input("  expect: { toHaveScreenshot: { maxDiffPixels: 0 } },\n  projects: ['x']")),
    ).toEqual([]);
  });

  it.each([
    ['M', 'src/ui/Orbit.tsx'],
    ['M', 'src/styles/tokens.css'],
    ['A', 'public/favicon.svg'],
    ['M', 'index.html'],
    ['M', 'vite.config.ts'],
    ['M', 'package.json'],
    ['M', 'pnpm-lock.yaml'],
    ['M', 'playwright.config.ts'],
    ['M', 'postcss.config.js'],
    ['M', 'e2e/visual.spec.ts'],
    ['A', 'e2e/fixtures.ts'],
    ['M', '.github/workflows/ci.yml'],
  ])('a baseline PR may not also change %s %s', (status, other) => {
    const problems = labelled([
      { status: 'M', path: png, deletions: 1 },
      { status, path: other, deletions: 1 },
    ]);
    expect(problems).toContain(
      `${png}: a PR that changes baselines may only also change docs and new e2e specs (${other})`,
    );
  });

  it('a new visual spec may land with its first baselines, with docs and progress notes', () => {
    expect(
      labelled([
        { status: 'A', path: 'e2e/visual.spec.ts', deletions: 0 },
        { status: 'A', path: png, deletions: 0 },
        { status: 'M', path: 'docs/TESTING.md', deletions: 1 },
        { status: 'M', path: 'PROGRESS.md', deletions: 1 },
      ]),
    ).toEqual([]);
  });

  describe('declared redesign (coach decision 2026-12-14, option A)', () => {
    const redesign = `${entry}\n+ - REDESIGN: today · new header`;
    const styleguidePng = 'e2e/__baselines__/visual.spec.ts/styleguide-light-orbit-desktop-chromium.png';

    it('reads the screens from added REDESIGN lines only', () => {
      expect(redesignedScreens('+ - REDESIGN: today, week · reason')).toEqual(['today', 'week']);
      expect(redesignedScreens('+  - REDESIGN: styleguide')).toEqual(['styleguide']);
      expect(redesignedScreens('- REDESIGN: today')).toEqual([]);
      expect(redesignedScreens('+ - redesign: today')).toEqual([]);
      expect(redesignedScreens('+ - REDESIGN: visual.spec.ts/today, week')).toEqual([
        'visual.spec.ts/today',
        'week',
      ]);
    });

    it('matches a screen by the file-name prefix up to a hyphen', () => {
      expect(baselineOfScreen(png, 'today')).toBe(true);
      expect(baselineOfScreen(png, 'today-light')).toBe(true);
      expect(baselineOfScreen(png, 'tod')).toBe(false);
      expect(baselineOfScreen(styleguidePng, 'orbit')).toBe(false);
      expect(baselineOfScreen('e2e/__baselines__/today/week-light.png', 'today')).toBe(false);
      // A spec-qualified screen covers only that spec's images.
      expect(baselineOfScreen(png, 'visual.spec.ts/today')).toBe(true);
      expect(
        baselineOfScreen('e2e/__baselines__/sessions.spec.ts/today-banner-x.png', 'visual.spec.ts/today'),
      ).toBe(false);
      expect(baselineOfScreen('src/today-light-x.png', 'today')).toBe(false);
    });

    it('lets the redesign carry its UI change with the new baselines of its screens', () => {
      expect(
        labelled(
          [
            { status: 'M', path: png, deletions: 1 },
            { status: 'M', path: 'src/client/Today.tsx', deletions: 4 },
            { status: 'M', path: 'src/styles/app.css', deletions: 2 },
            { status: 'M', path: 'src/i18n/locales/en.json', deletions: 1 },
            { status: 'A', path: 'e2e/today.spec.ts', deletions: 0 },
          ],
          redesign,
        ),
      ).toEqual([]);
    });

    it('still needs the label, the entry and the report', () => {
      const changes = [
        { status: 'M', path: png, deletions: 1 },
        { status: 'M', path: 'src/client/Today.tsx', deletions: 4 },
      ];
      expect(checkIntegrity(base({ changes, testChangesDiff: '+ - REDESIGN: today' }))).toEqual([
        `${png}: baseline changed without the coach-applied integrity-change label`,
        `${png}: baseline changed without a docs/TEST_CHANGES.md entry`,
        `${png}: baseline changed without the latest baselines report covering this image`,
      ]);
    });

    it.each([
      ['A', 'e2e/__baselines__/visual.spec.ts/week-light-desktop-chromium.png'],
      ['D', 'e2e/__baselines__/visual.spec.ts/week-light-desktop-chromium.png'],
    ])('refuses an %s baseline of an undeclared screen', (status, path) => {
      const changes = [
        { status: 'M', path: png, deletions: 1 },
        { status, path, deletions: 1 },
      ];
      expect(labelled(changes, `${redesign}\n+ ${path}`)).toEqual([
        `${path}: a redesign PR may only change baselines of the screens it declares (today)`,
      ]);
    });

    it('a deleted baseline of a declared screen needs the report to say deleted', () => {
      const gone = 'e2e/__baselines__/visual.spec.ts/today-dark-desktop-chromium.png';
      expect(
        labelled(
          [
            { status: 'M', path: png, deletions: 1 },
            { status: 'D', path: gone, deletions: 1 },
          ],
          `${redesign}\n+ ${gone}`,
        ),
      ).toEqual([]);
    });

    it('a REDESIGN line being removed is no declaration', () => {
      const changes = [
        { status: 'M', path: png, deletions: 1 },
        { status: 'M', path: 'src/client/Today.tsx', deletions: 1 },
      ];
      expect(labelled(changes, `${entry}\n- - REDESIGN: today`)).toContain(
        `${png}: a PR that changes baselines may only also change docs and new e2e specs (src/client/Today.tsx)`,
      );
    });

    it('refuses baselines of a screen it does not declare', () => {
      expect(
        labelled(
          [
            { status: 'M', path: png, deletions: 1 },
            { status: 'M', path: styleguidePng, deletions: 1 },
            { status: 'M', path: 'src/styles/tokens.css', deletions: 1 },
          ],
          `${redesign}\n+ ${styleguidePng}`,
        ),
      ).toEqual([
        `${styleguidePng}: a redesign PR may only change baselines of the screens it declares (today)`,
      ]);
    });

    it.each([
      ['M', 'e2e/visual.spec.ts'],
      ['M', 'e2e/smoke.spec.ts'],
      ['D', 'e2e/smoke.spec.ts'],
      ['A', 'e2e/tsconfig.json'],
      ['A', 'e2e/shim.ts'],
      ['M', 'tsconfig.json'],
      ['A', '.npmrc'],
      ['M', 'pnpm-workspace.yaml'],
      ['M', 'vite.config.ts'],
      ['M', 'playwright.config.ts'],
      ['M', 'package.json'],
      ['M', 'pnpm-lock.yaml'],
      ['M', '.github/workflows/ci.yml'],
      ['M', '.github/actions/setup/action.yml'],
      ['M', 'vitest.config.ts'],
      ['A', 'scripts/checks/x.ts'],
      ['M', 'scripts/test-integrity/check.ts'],
      ['M', '.claude/hooks/policy.ts'],
      ['M', '.claude/settings.json'],
      ['M', 'scripts/merge-when-green.sh'],
    ])('may not change how screenshots are taken or compared: %s %s', (status, other) => {
      expect(
        labelled(
          [
            { status: 'M', path: png, deletions: 1 },
            { status, path: other, deletions: 1 },
          ],
          `${redesign}\n+ ${other}`,
        ),
      ).toContain(`${png}: a redesign PR may not change how screenshots are taken or compared (${other})`);
    });
  });

  it('refuses every update flag, everywhere, including the baselines workflow', () => {
    for (const mode of ['all', 'changed', 'missing', 'none']) {
      const line = `      - run: pnpm exec playwright test --grep @visual --update-snapshots=${mode}`;
      expect(findForbiddenFlags(BASELINES_WORKFLOW, line), mode).toHaveLength(1);
    }
  });

  it.each([
    '      - run: pnpm exec playwright test -u',
    '      - run: pnpm exec playwright test -uall --grep x',
    '      - run: pnpm exec playwright test "-u"',
    '      - run: pnpm test:e2e -u',
    '      - run: pnpm run test:unit -u',
    '            projects: --project=iphone-15-webkit -u',
    '"test:unit": "vitest run -u"',
    '"test:unit": "vitest run --update"',
    '      - run: npx vitest --updateSnapshot',
  ])('catches update flags near a test run: %s', (line) => {
    expect(findForbiddenFlags('.github/workflows/ci.yml', line)).toHaveLength(1);
  });

  it.each([
    '      - run: git push -u origin x',
    '      - run: set -euo pipefail',
    '      - run: pnpm update',
  ])('leaves unrelated -u / update alone: %s', (line) => {
    expect(findForbiddenFlags('.github/workflows/ci.yml', line)).toEqual([]);
  });

  it('refuses continue-on-error outside the baselines workflow and || after a test command', () => {
    const wf = '.github/workflows/ci.yml';
    expect(findSwallowedFailures(wf, '        continue-on-error: true')).toHaveLength(1);
    expect(findSwallowedFailures(wf, '        continue-on-error: ${{ always() }}')).toHaveLength(1);
    expect(findSwallowedFailures(wf, '        continue-on-error: false')).toEqual([]);
    expect(findSwallowedFailures(BASELINES_WORKFLOW, '        continue-on-error: true')).toEqual([]);
    expect(findSwallowedFailures(wf, '      - run: pnpm exec playwright test || true')).toHaveLength(1);
    expect(findSwallowedFailures(wf, '      - run: deno test --frozen tests/ || echo ok')).toHaveLength(1);
    expect(findSwallowedFailures(wf, '      - run: cat log || true')).toEqual([]);
    expect(findSwallowedFailures('package.json', '"t": "vitest || true"')).toEqual([]);
  });

  const job = (steps: string) => `jobs:\n  e2e:\n    runs-on: ubuntu-latest\n    steps:\n${steps}\n`;
  const testStep = '      - run: pnpm exec playwright test --project=x';

  it('every ci.yml job that runs tests must end with the clean-tree guard', () => {
    expect(findUnguardedJobs(job(testStep))).toEqual([
      ".github/workflows/ci.yml: job e2e runs tests but doesn't end with the clean-tree guard step",
    ]);
    expect(findUnguardedJobs(job(`${testStep}\n${CLEAN_TREE_GUARD}`))).toEqual([]);
    expect(findUnguardedJobs(job(`${CLEAN_TREE_GUARD}\n${testStep}`))).toHaveLength(1);
    expect(
      findUnguardedJobs(job(`${testStep}\n${CLEAN_TREE_GUARD.replace('always()', 'false')}`)),
    ).toHaveLength(1);
    expect(findUnguardedJobs(job('      - run: pnpm build'))).toEqual([]);
  });

  const commitJob = (...run: string[]) =>
    [
      'jobs:',
      '  commit:',
      `    name: ${BASELINES_MANIFEST_JOB}`,
      '    runs-on: ubuntu-latest',
      '    steps:',
      ...run.map((r) => `      - run: ${r}`),
      '',
    ].join('\n');
  const ok = commitJob('git hash-object "$f"', 'printf \'baseline-report: %s %s\\n\' "$p" "$b"', 'git push');

  it('the baselines workflow may only be started by hand', () => {
    expect(checkBaselinesWorkflow(`on:\n  workflow_dispatch:\n    inputs: {}\n${ok}`)).toEqual([]);
    expect(checkBaselinesWorkflow(`on:\n  workflow_dispatch:\n  workflow_call:\n${ok}`)).toHaveLength(1);
    expect(checkBaselinesWorkflow(`on:\n  pull_request:\n${ok}`)).toHaveLength(1);
  });

  it('the job whose log is trusted must exist and run no PR code', () => {
    const on = 'on:\n  workflow_dispatch:\n';
    const needsOne = `${BASELINES_WORKFLOW}: needs exactly one job named '${BASELINES_MANIFEST_JOB}'`;
    expect(checkBaselinesWorkflow(`${on}jobs:\n  x:\n    name: Other\n`)).toEqual([needsOne]);
    const twice = `${on}${commitJob('true')}${commitJob('true').replace('jobs:\n  commit:', '  commit2:')}`;
    expect(checkBaselinesWorkflow(twice)).toEqual([needsOne]);
    for (const bad of [
      'pnpm install',
      'npx something',
      'node scripts/x.js',
      'pnpm exec playwright test',
      'git log -1 --format=%s',
      'git --no-pager log -1',
      'git cat-file -p HEAD',
      'cat package.json',
      'bash ./scripts/x.sh',
      'python3 x.py',
      'make all',
      './scripts/x.sh',
    ]) {
      expect(checkBaselinesWorkflow(`${on}${commitJob(bad)}`), bad).toHaveLength(1);
    }
    const withLocalAction = `${on}${commitJob('true')}      - uses: ./.github/actions/setup\n`;
    expect(checkBaselinesWorkflow(withLocalAction)).toHaveLength(1);
    expect(
      checkBaselinesWorkflow(`${on}${commitJob('ls node_modules # node is mentioned only here')}`),
    ).toEqual([]);
  });

  it('the baselines workflow is a protected file once it exists', () => {
    const changes = [{ status: 'M', path: BASELINES_WORKFLOW, deletions: 1 }];
    expect(checkIntegrity(base({ changes }))).toEqual([
      `${BASELINES_WORKFLOW}: protected integrity file changed (needs the coach; see docs/TESTING.md)`,
    ]);
  });
});
