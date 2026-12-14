import { describe, expect, it } from 'vitest';
import {
  checkIntegrity,
  ciGateNeeds,
  findForbiddenFlags,
  findMarkers,
  isTestFile,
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
  const ev = (name: string, login: string, app?: string) => ({
    event: 'labeled',
    label: { name },
    actor: { login },
    performed_via_github_app: app ? { slug: app } : null,
  });
  it('counts only labels the owner applied without an app', () => {
    const events = [
      ev('update-baselines', 'granterogers'),
      ev('integrity-change', 'granterogers', 'claude'),
      ev('other', 'someone'),
    ];
    expect(trustedLabels(['update-baselines', 'integrity-change', 'other'], events, 'granterogers')).toEqual([
      'update-baselines',
    ]);
  });
  it('uses the most recent labeled event', () => {
    const events = [ev('update-baselines', 'granterogers'), ev('update-baselines', 'granterogers', 'claude')];
    expect(trustedLabels(['update-baselines'], events, 'granterogers')).toEqual([]);
  });
});
