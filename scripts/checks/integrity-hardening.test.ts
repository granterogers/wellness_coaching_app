import { describe, expect, it } from 'vitest';
import {
  checkIntegrity,
  ciGateNeeds,
  findForbiddenFlags,
  findGateNameSpoofs,
  findMarkers,
  isTestFile,
  PROTECTED,
  trustedLabels,
  type Input,
} from '../test-integrity/check.ts';

const dot = (a: string, b: string) => `${a}.${b}`;
const input = (over: Partial<Input> = {}): Input => ({
  changes: [],
  baseFiles: {},
  headFiles: {},
  testChangesDiff: '',
  labels: [],
  isRelease: false,
  ...over,
});
const ci = (needs: string) =>
  `jobs:\n  static:\n    runs-on: x\n  ci-gate:\n    name: gate\n    needs: [${needs}]\n    runs-on: x\n`;

describe('hardened markers (review #6)', () => {
  it.each([
    `${dot('it', 'skipIf')}(true)('x', fn)`,
    `${dot('it', 'runIf')}(false)('x', fn)`,
    `${dot('it', 'fails')}('x', fn)`,
    `${dot('describe.concurrent', 'skip')}('x', fn)`,
    `${dot('test.describe.serial', 'skip')}('x', fn)`,
    "test('x', { sk" + 'ip: true }, fn)',
    "test('x', { fa" + 'ils: true }, fn)',
    "test('x', (ctx) => { ctx" + '.sk' + 'ip(); })',
  ])('flags %s', (src) => {
    expect(findMarkers('a.test.ts', src)).not.toEqual([]);
  });

  it('recognises every spec extension Playwright and Vitest run', () => {
    for (const ext of ['jsx', 'cjs', 'mts', 'cts']) expect(isTestFile(`e2e/a.spec.${ext}`)).toBe(true);
  });
});

describe('forbidden flags (review #7)', () => {
  it('flags retry and selection flags in scripts and workflows, not comments', () => {
    expect(findForbiddenFlags('package.json', '"test:e2e": "playwright test --re' + 'tries=2"')).toHaveLength(
      1,
    );
    expect(
      findForbiddenFlags(
        '.github/workflows/ci.yml',
        'run: pnpm exec playwright test --grep-' + 'invert @slow',
      ),
    ).toHaveLength(1);
    expect(findForbiddenFlags('.github/workflows/ci.yml', '# never use --re' + 'tries here')).toEqual([]);
    expect(findForbiddenFlags('package.json', '"test": "vitest run"')).toEqual([]);
  });
});

describe('runner config changes (review #7)', () => {
  it('need a TEST_CHANGES entry', () => {
    const changes = [{ status: 'M', path: 'playwright.config.ts', deletions: 0 }];
    expect(checkIntegrity(input({ changes }))).toEqual([
      'playwright.config.ts: test-runner config changed without a docs/TEST_CHANGES.md entry',
    ]);
    expect(
      checkIntegrity(input({ changes, testChangesDiff: '+ playwright.config.ts: new project' })),
    ).toEqual([]);
  });
});

describe('renames (review #5)', () => {
  it('a renamed test reported as delete + add needs an entry', () => {
    const changes = [
      { status: 'D', path: 'src/shared/time.test.ts', deletions: 40 },
      { status: 'A', path: 'src/shared/t2.test.ts', deletions: 0 },
    ];
    expect(checkIntegrity(input({ changes }))).toEqual([
      'src/shared/time.test.ts: existing test changed without a docs/TEST_CHANGES.md entry',
    ]);
  });
});

describe('ci-gate needs (review #2)', () => {
  it('parses flow and block styles', () => {
    expect(ciGateNeeds(ci('static, integrity, db'))).toEqual(['static', 'integrity', 'db']);
    expect(
      ciGateNeeds('jobs:\n  ci-gate:\n    needs:\n      - static\n      - integrity\n    runs-on: x\n'),
    ).toEqual(['static', 'integrity']);
  });

  it('fails when ci-gate drops a job or integrity', () => {
    const problems = checkIntegrity(
      input({
        baseFiles: { '.github/workflows/ci.yml': ci('static, integrity, db') },
        headFiles: { '.github/workflows/ci.yml': ci('static, db') },
      }),
    );
    expect(problems).toEqual([
      '.github/workflows/ci.yml: ci-gate must need integrity',
      '.github/workflows/ci.yml: ci-gate no longer needs integrity',
    ]);
  });

  it('allows adding jobs', () => {
    expect(
      checkIntegrity(
        input({
          baseFiles: { '.github/workflows/ci.yml': ci('static, integrity') },
          headFiles: { '.github/workflows/ci.yml': ci('static, integrity, e2e') },
        }),
      ),
    ).toEqual([]);
  });
});

describe('trusted labels (review #8)', () => {
  const push = '2026-12-14T11:00:00Z';
  const ev = (name: string, login: string, app?: string, at = '2026-12-14T12:00:00Z') => ({
    event: 'labeled',
    label: { name },
    actor: { login },
    performed_via_github_app: app ? { slug: app } : null,
    created_at: at,
  });
  it('counts only labels the owner applied without an app', () => {
    const events = [
      ev('update-baselines', 'granterogers'),
      ev('integrity-change', 'granterogers', 'claude'),
      ev('other', 'someone'),
    ];
    expect(
      trustedLabels(['update-baselines', 'integrity-change', 'other'], events, 'granterogers', push),
    ).toEqual(['update-baselines']);
  });
  it('uses the most recent labeled event', () => {
    const events = [
      ev('update-baselines', 'granterogers'),
      ev('update-baselines', 'granterogers', 'claude', '2026-12-14T13:00:00Z'),
    ];
    expect(trustedLabels(['update-baselines'], events, 'granterogers', push)).toEqual([]);
  });
});

describe('labels cover only commits the coach saw (re-review #3)', () => {
  const ev = (login: string, at: string, app?: string) => ({
    event: 'labeled',
    label: { name: 'integrity-change' },
    actor: { login },
    performed_via_github_app: app ? { slug: app } : null,
    created_at: at,
  });
  it('ignores a label applied before the latest push', () => {
    const events = [ev('granterogers', '2026-12-14T10:00:00Z')];
    expect(trustedLabels(['integrity-change'], events, 'granterogers', '2026-12-14T11:00:00Z')).toEqual([]);
  });
  it('accepts the coach re-applying the label after the push', () => {
    const events = [ev('granterogers', '2026-12-14T10:00:00Z'), ev('granterogers', '2026-12-14T12:00:00Z')];
    expect(trustedLabels(['integrity-change'], events, 'granterogers', '2026-12-14T11:00:00Z')).toEqual([
      'integrity-change',
    ]);
  });
  it('judges by time, not by the order events arrive in', () => {
    const events = [
      ev('granterogers', '2026-12-14T09:00:00Z', 'claude'),
      ev('granterogers', '2026-12-14T12:00:00Z'),
    ];
    expect(trustedLabels(['integrity-change'], events, 'granterogers', '2026-12-14T11:00:00Z')).toEqual([
      'integrity-change',
    ]);
    const reversed = [
      ev('granterogers', '2026-12-14T12:00:00Z'),
      ev('granterogers', '2026-12-14T13:00:00Z', 'claude'),
    ];
    expect(
      trustedLabels(['integrity-change'], reversed.reverse(), 'granterogers', '2026-12-14T11:00:00Z'),
    ).toEqual([]);
  });
  it('trusts nothing when the push time is unknown', () => {
    expect(
      trustedLabels(['integrity-change'], [ev('granterogers', '2026-12-14T12:00:00Z')], 'granterogers', ''),
    ).toEqual([]);
  });
});

describe('guardrail files are protected (re-review #1)', () => {
  it.each(['.claude/hooks/policy.ts', '.claude/settings.json', 'scripts/merge-when-green.sh'])(
    '%s',
    (path) => {
      expect(PROTECTED.some((p) => path.startsWith(p))).toBe(true);
      const problems = checkIntegrity(input({ changes: [{ status: 'M', path, deletions: 1 }] }));
      expect(problems.join('\n')).toContain('protected integrity file changed');
    },
  );
});

describe('gate check names cannot be spoofed (re-review #2)', () => {
  const wf = '.github/workflows/x.yml';
  it.each([
    '    name: test-integrity (trusted)',
    "    name: 'ci-gate (full)'",
    '  ci-gate:',
    '  test-integrity-copy:',
  ])('flags "%s" in another workflow', (line) => {
    expect(findGateNameSpoofs(wf, `jobs:\n${line}\n`)).toHaveLength(1);
    expect(checkIntegrity(input({ headFiles: { [wf]: `jobs:\n${line}\n` } })).length).toBeGreaterThan(0);
  });
  it('allows the gate workflows themselves and unrelated names', () => {
    expect(findGateNameSpoofs('.github/workflows/ci.yml', '  ci-gate:\n    name: ci-gate (full)\n')).toEqual(
      [],
    );
    expect(
      findGateNameSpoofs('.github/workflows/integrity-gate.yml', '    name: test-integrity (trusted)\n'),
    ).toEqual([]);
    expect(findGateNameSpoofs(wf, 'jobs:\n  lint:\n    name: lint\n')).toEqual([]);
  });
});
